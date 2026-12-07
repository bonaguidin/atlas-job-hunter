import type { Targeting } from "./config";
import { Telegram } from "./telegram";
import { inWindow } from "./time";

/**
 * Account-level Claude API failures: every call fails the same way until you
 * fixes something in the Anthropic console, so scoring stops and Atlas says so.
 * Rate limits (429) and overloads are left out: those clear on their own.
 */
export type ClaudeProblem = "credits" | "spend_limit" | "bad_key" | "no_access";

export function claudeProblem(err: unknown): ClaudeProblem | null {
  const status = (err as { status?: number } | null)?.status;
  const text = String((err as { message?: string } | null)?.message ?? err);
  if (/credit balance/i.test(text)) return "credits";
  if (/usage limit|spend limit/i.test(text)) return "spend_limit";
  if (status === 401) return "bad_key";
  if (status === 403) return "no_access";
  return null;
}

/** Thrown by scoring so the run stops instead of burning every job's retries. */
export class ClaudeBlocked extends Error {
  constructor(
    readonly problem: ClaudeProblem,
    cause: unknown,
  ) {
    super(`Claude ${problem}: ${String((cause as { message?: string })?.message ?? cause).slice(0, 200)}`);
  }
}

interface BlockedState {
  problem: ClaudeProblem;
  since: string;
  detail: string;
  alerted_at?: string;
}

const KEY = "claude_blocked";
const REMIND_HOURS = 24;
const BILLING = "https://console.anthropic.com/settings/billing";

export function problemText(p: ClaudeProblem): string {
  switch (p) {
    case "credits":
      return `Claude is out of API credits, so job scoring has stopped. Add credits at ${BILLING} (turning on auto-reload there stops this from happening again).`;
    case "spend_limit":
      return `Claude hit the monthly spend limit set in the Anthropic console, so job scoring has stopped. Raise the limit at https://console.anthropic.com/settings/limits or wait for the month to reset.`;
    case "bad_key":
      return "Claude rejected the API key, so job scoring has stopped. Make a new key in the Anthropic console and save it with <code>wrangler secret put ANTHROPIC_API_KEY</code>.";
    case "no_access":
      return "Claude refused access for this API key (HTTP 403), so job scoring has stopped. Check the key's workspace in the Anthropic console.";
  }
}

export async function readBlocked(db: D1Database): Promise<BlockedState | null> {
  const row = await db.prepare("SELECT value FROM meta WHERE key = ?1").bind(KEY).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as BlockedState) : null;
}

async function writeBlocked(db: D1Database, s: BlockedState) {
  await db
    .prepare("INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2")
    .bind(KEY, JSON.stringify(s))
    .run();
}

/** Records an account-level failure. Keeps the original start time if it was already blocked. */
export async function markBlocked(db: D1Database, problem: ClaudeProblem, detail: string, now: Date) {
  const prev = await readBlocked(db);
  await writeBlocked(db, {
    problem,
    since: prev?.since ?? now.toISOString(),
    detail: detail.slice(0, 300),
    alerted_at: prev?.problem === problem ? prev.alerted_at : undefined,
  });
}

/**
 * Warns you inside the alert window: once when Claude starts failing, again
 * every 24 hours while it lasts, and once when it works again. Returns what it sent.
 */
export async function syncClaudeAlert(
  db: D1Database,
  tg: Telegram,
  chatId: string,
  t: Targeting,
  now: Date,
  claudeWorked: boolean,
): Promise<"down" | "recovered" | null> {
  const s = await readBlocked(db);
  if (!s) return null;
  if (claudeWorked) {
    await db.prepare("DELETE FROM meta WHERE key = ?1").bind(KEY).run();
    if (!s.alerted_at) return null;
    await tg.sendMessage(chatId, "✅ Claude is working again, and job scoring has picked back up.");
    return "recovered";
  }
  if (!inWindow(now, t.alerts.timezone, t.alerts.window_local)) return null;
  if (s.alerted_at && now.getTime() - Date.parse(s.alerted_at) < REMIND_HOURS * 36e5) return null;
  await tg.sendMessage(
    chatId,
    `⚠️ ${problemText(s.problem)}\n\nJobs found meanwhile wait up to 3 days for scoring, so nothing is lost if this is fixed soon.`,
  );
  await writeBlocked(db, { ...s, alerted_at: now.toISOString() });
  return "down";
}
