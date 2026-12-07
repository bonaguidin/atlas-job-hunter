import { dispatchAlerts, feedFailLine, maybeSendDigest } from "./alerts";
import { ClaudeBlocked, claudeProblem, markBlocked, problemText, readBlocked, syncClaudeAlert } from "./claude-health";
import { companies, targeting } from "./config";
import { maybeSendRecap } from "./recap";
import { pollBatch } from "./poll";
import { runDemo } from "./demo";
import { helpText, syncCommands } from "./help";
import { claudeScorer, scorePending } from "./score";
import { claudeTailorer } from "./tailor";
import { processTailorQueue, requestTailor } from "./tailor-run";
import { Telegram, escapeHtml } from "./telegram";
import { localTime } from "./time";
import type { Env } from "./types";

const DECISIONS = new Set(["apply", "skip", "not_for_me"]);
const DECISION_LABEL: Record<string, string> = {
  apply: "Applying",
  skip: "Skipped",
  not_for_me: "Not for me",
};

/** Jobs scored in the last 24 hours, for the daily cost cap. */
async function scoredLastDay(db: D1Database, now: Date): Promise<number> {
  const since = new Date(now.getTime() - 864e5).toISOString();
  const row = await db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE scored_at > ?1").bind(since).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function runOnce(env: Env, now: Date, f: typeof fetch = fetch) {
  // Each step runs on its own: one failure (a Telegram error, a bad board) must
  // not stop the steps after it, such as the evening recap. Errors show in /status.
  const errors: string[] = [];
  const safe = async <T>(name: string, step: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await step();
    } catch (err) {
      errors.push(`${name}: ${String(err).slice(0, 200)}`);
      return fallback;
    }
  };

  // Resumes first: you are waiting on these, and polling can take a while.
  let tailored = 0;
  if (env.ANTHROPIC_API_KEY && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    const tg = new Telegram(env.TELEGRAM_BOT_TOKEN, f);
    const model = env.TAILOR_MODEL ?? env.SCORING_MODEL;
    tailored = await safe(
      "tailor",
      () =>
        processTailorQueue(env.DB, tg, env.TELEGRAM_CHAT_ID!, claudeTailorer(env), model, now, f).catch(async (err) => {
          const problem = claudeProblem(err);
          if (problem) await markBlocked(env.DB, problem, String(err), now);
          throw err;
        }),
      0,
    );
  }

  const poll = await safe("poll", () => pollBatch(env.DB, companies, targeting, now, f), {
    polled: 0,
    failed: 0,
    newJobs: 0,
    passedRules: 0,
  });

  let scored = 0;
  if (env.ANTHROPIC_API_KEY) {
    const cap = Number(env.SCORE_DAILY_CAP ?? "150");
    const remaining = cap - (await safe("cap", () => scoredLastDay(env.DB, now), cap));
    const limit = Math.min(Number(env.SCORE_BATCH ?? "4"), remaining);
    if (limit > 0) {
      scored = await safe(
        "score",
        () =>
          scorePending(env.DB, claudeScorer(env), limit, now, f, targeting).catch(async (err) => {
            if (err instanceof ClaudeBlocked) await markBlocked(env.DB, err.problem, err.message, now);
            throw err;
          }),
        0,
      );
    }
  }

  let alerted = 0;
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    const tg = new Telegram(env.TELEGRAM_BOT_TOKEN, f);
    const chat = env.TELEGRAM_CHAT_ID;
    await safe("commands", () => syncCommands(env.DB, tg), false);
    await safe("claude", () => syncClaudeAlert(env.DB, tg, chat, targeting, now, scored > 0 || tailored > 0), null);
    alerted = await safe("alerts", () => dispatchAlerts(env.DB, tg, chat, targeting, now), 0);
    await safe("digest", () => maybeSendDigest(env.DB, tg, chat, targeting, now), false);
    await safe("recap", () => maybeSendRecap(env.DB, tg, chat, targeting, now), false);
  }

  const summary = { at: now.toISOString(), ...poll, scored, alerted, ...(tailored ? { tailored } : {}), ...(errors.length ? { errors } : {}) };
  await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('last_run', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1")
    .bind(JSON.stringify(summary))
    .run();
  return summary;
}

interface TgUpdate {
  message?: { chat: { id: number }; text?: string };
  callback_query?: {
    id: string;
    data?: string;
    from: { id: number };
    message?: { chat: { id: number }; message_id: number };
  };
}

async function handleTelegram(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!env.TELEGRAM_WEBHOOK_SECRET || req.headers.get("x-telegram-bot-api-secret-token") !== env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("forbidden", { status: 403 });
  }
  if (!env.TELEGRAM_BOT_TOKEN) return new Response("bot not configured", { status: 500 });
  const tg = new Telegram(env.TELEGRAM_BOT_TOKEN);
  const update = (await req.json()) as TgUpdate;

  if (update.message) {
    const chatId = String(update.message.chat.id);
    if (!env.TELEGRAM_CHAT_ID) {
      // Setup aid: tells you the chat id to store as a secret.
      await tg.sendMessage(chatId, `Your chat id is <code>${chatId}</code>. Save it as the TELEGRAM_CHAT_ID secret.`);
      return new Response("ok");
    }
    if (chatId !== env.TELEGRAM_CHAT_ID) return new Response("ok"); // ignore strangers
    const text = update.message.text ?? "";
    if (text.startsWith("/help") || text.startsWith("/start")) {
      await tg.sendMessage(chatId, helpText(targeting));
      return new Response("ok");
    }
    if (update.message.text?.startsWith("/demo")) {
      if (!env.ANTHROPIC_API_KEY) {
        await tg.sendMessage(chatId, "Scoring isn't set up: the ANTHROPIC_API_KEY secret is missing.");
        return new Response("ok");
      }
      await tg.sendMessage(chatId, "Scoring a few already-posted jobs. This takes about 30 seconds.");
      // Reply to Telegram right away; scoring continues in the background.
      ctx.waitUntil(
        runDemo(env.DB, tg, chatId, claudeScorer(env), companies, targeting, new Date())
          .then((n) => (n === 0 ? tg.sendMessage(chatId, "No posted jobs passed the rules to demo with.") : undefined))
          .catch((err) => tg.sendMessage(chatId, `Demo failed: ${escapeHtml(String(err)).slice(0, 300)}`)),
      );
      return new Response("ok");
    }
    if (update.message.text?.startsWith("/recap")) {
      const sent = await maybeSendRecap(env.DB, tg, chatId, targeting, new Date(), { force: true }).catch(
        async (err) => {
          await tg.sendMessage(chatId, `Recap failed: ${escapeHtml(String(err)).slice(0, 300)}`);
          return true;
        },
      );
      if (!sent) await tg.sendMessage(chatId, "No recap to send.");
      return new Response("ok");
    }
    if (update.message.text?.startsWith("/status")) {
      const last = await env.DB.prepare("SELECT value FROM meta WHERE key = 'last_run'").first<{ value: string }>();
      const counts = await env.DB.prepare(
        `SELECT COUNT(*) AS jobs, SUM(seeded = 0) AS fresh, SUM(alert_status = 'queued') AS queued,
                SUM(alert_status = 'sent') AS sent FROM jobs`,
      ).first<Record<string, number>>();
      const { results: broken } = await env.DB.prepare(
        "SELECT company_key, fail_count, last_error FROM company_state WHERE fail_count >= 3 ORDER BY fail_count DESC LIMIT 10",
      ).all<{ company_key: string; fail_count: number; last_error: string | null }>();
      const blocked = await readBlocked(env.DB);
      await tg.sendMessage(
        chatId,
        `<b>Status</b>\nLast run: <code>${escapeHtml(last?.value ?? "never")}</code>\n` +
          `Jobs tracked: ${counts?.jobs ?? 0}, new since watching: ${counts?.fresh ?? 0}, queued: ${counts?.queued ?? 0}, alerts sent: ${counts?.sent ?? 0}` +
          (blocked ? `\n\n<b>⚠️ Scoring stopped</b> since ${escapeHtml(blocked.since)}: ${problemText(blocked.problem)}` : "") +
          (broken.length ? `\n\n<b>Feeds failing:</b>\n${broken.map(feedFailLine).join("\n")}` : ""),
      );
      return new Response("ok");
    }
    // Any other command: show what exists rather than staying silent.
    if (text.startsWith("/")) await tg.sendMessage(chatId, `I don't know ${escapeHtml(text.split(/\s/)[0])}.\n\n${helpText(targeting)}`);
    return new Response("ok");
  }

  const cb = update.callback_query;
  if (cb?.data && cb.message) {
    if (String(cb.from.id) !== env.TELEGRAM_CHAT_ID && String(cb.message.chat.id) !== env.TELEGRAM_CHAT_ID) {
      return new Response("ok");
    }
    const [decision, idRaw] = cb.data.split(":");
    const id = Number(idRaw);
    if (decision === "tailor" && Number.isInteger(id)) {
      const queued = await requestTailor(env.DB, id, new Date());
      await tg.answerCallback(cb.id, queued ? "Tailoring again: about 2 minutes" : "Already tailoring this one");
      return new Response("ok");
    }
    if (DECISIONS.has(decision) && Number.isInteger(id)) {
      await env.DB.prepare("UPDATE jobs SET decision = ?1, decided_at = ?2 WHERE id = ?3")
        .bind(decision, new Date().toISOString(), id)
        .run();
      let label = `${DECISION_LABEL[decision]} ✓`;
      let toast = DECISION_LABEL[decision];
      // Applying means you'll send a resume: start tailoring one now.
      if (decision === "apply" && env.ANTHROPIC_API_KEY) {
        const queued = await requestTailor(env.DB, id, new Date());
        label = "Applying ✓ · resume on its way";
        toast = queued ? "Tailoring your resume: about 2 minutes" : "Resume already on its way";
      }
      const job = await env.DB.prepare("SELECT url FROM jobs WHERE id = ?1").bind(id).first<{ url: string }>();
      // Keep the posting link, and swap the choices for what was picked.
      await tg.editReplyMarkup(cb.message.chat.id, cb.message.message_id, {
        inline_keyboard: [
          ...(job ? [[{ text: "Open posting", url: job.url }]] : []),
          [{ text: label, callback_data: "noop:0" }],
        ],
      });
      await tg.answerCallback(cb.id, toast);
    } else {
      await tg.answerCallback(cb.id, "Already recorded");
    }
  }
  return new Response("ok");
}

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runOnce(env, new Date()));
  },

  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/telegram") return handleTelegram(req, env, ctx);
    if (url.pathname === "/health") {
      const last = await env.DB.prepare("SELECT value FROM meta WHERE key = 'last_run'").first<{ value: string }>();
      const local = localTime(new Date(), env.TIMEZONE);
      return Response.json({ ok: true, local, lastRun: last ? JSON.parse(last.value) : null });
    }
    return new Response("not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
