import type { Targeting } from "./config";
import { escapeHtml, Telegram } from "./telegram";
import { inWindow, localTime } from "./time";

const EXPIRE_AFTER_HOURS = 72;

export interface AlertRow {
  id: number;
  title: string;
  company_name: string;
  /** "<ats>:<slug>" */
  company_key?: string;
  location: string | null;
  remote: number;
  url: string;
  pay_min: number | null;
  pay_max: number | null;
  score: number;
  tier: number;
  score_reason: string | null;
  first_seen_at: string;
  repost_of: number | null;
  needs_relocation: number;
  degree_required?: number | null;
}

/** One line per failing feed, with the last error so the cause is visible without a database query. */
export function feedFailLine(b: { company_key: string; fail_count: number; last_error: string | null }): string {
  const err = b.last_error ? `, last error: ${b.last_error.slice(0, 120)}` : "";
  return `• ${escapeHtml(b.company_key)}: ${b.fail_count} fails in a row${escapeHtml(err)}`;
}

const money = (n: number) => `$${Math.round(n / 1000)}k`;

function ago(fromIso: string, now: Date): string {
  const mins = Math.max(0, Math.round((now.getTime() - Date.parse(fromIso)) / 60000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

export function formatAlert(j: AlertRow, now: Date): string {
  const pay = j.pay_min && j.pay_max ? `${money(j.pay_min)} to ${money(j.pay_max)}` : "pay not listed";
  const where = [j.location, j.remote ? "remote" : null].filter(Boolean).join(", ");
  const flags = [j.repost_of ? "repost" : null, j.needs_relocation ? "needs relocation" : null].filter(Boolean);
  return [
    `<b>${escapeHtml(j.title)}</b>`,
    [j.company_name, where || "location not stated"].map(escapeHtml).join(" · "),
    `${pay} · score ${j.score} · tier ${j.tier} · spotted ${ago(j.first_seen_at, now)}${flags.length ? ` · ${flags.join(", ")}` : ""}`,
    j.score_reason ? `<i>${escapeHtml(j.score_reason)}</i>` : "",
    j.degree_required ? "🎓 Degree required: reach out to the hiring manager directly rather than only applying." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The buttons under an alert. One link: every source is the employer's own job
 * board, so the posting link always goes to the real thing.
 */
export function alertButtons(j: Pick<AlertRow, "id" | "url">) {
  return {
    inline_keyboard: [
      [{ text: "Open posting", url: j.url }],
      [
        { text: "Applying + resume", callback_data: `apply:${j.id}` },
        { text: "Skip", callback_data: `skip:${j.id}` },
        { text: "Not for me", callback_data: `not_for_me:${j.id}` },
      ],
    ],
  };
}

export const ALERT_COLUMNS = `id, title, company_name, company_key, location, remote, url, pay_min, pay_max, score, tier,
  score_reason, first_seen_at, repost_of, needs_relocation, degree_required`;

/**
 * Sends queued live alerts, best score first, only inside the alert window
 * and never more than max_per_hour in any rolling hour. Jobs found outside
 * the window wait for it to open.
 */
export async function dispatchAlerts(
  db: D1Database,
  tg: Telegram,
  chatId: string,
  t: Targeting,
  now: Date,
): Promise<number> {
  const expireBefore = new Date(now.getTime() - EXPIRE_AFTER_HOURS * 36e5).toISOString();
  await db
    .prepare("UPDATE jobs SET alert_status = 'expired' WHERE alert_status = 'queued' AND (first_seen_at < ?1 OR closed_at IS NOT NULL)")
    .bind(expireBefore)
    .run();

  if (!inWindow(now, t.alerts.timezone, t.alerts.window_local)) return 0;

  const hourAgo = new Date(now.getTime() - 36e5).toISOString();
  const sent = await db
    .prepare("SELECT COUNT(*) AS n FROM jobs WHERE alert_status = 'sent' AND alerted_at > ?1")
    .bind(hourAgo)
    .first<{ n: number }>();
  const slots = t.alerts.max_per_hour - (sent?.n ?? 0);
  if (slots <= 0) return 0;

  const { results } = await db
    .prepare(`SELECT ${ALERT_COLUMNS} FROM jobs WHERE alert_status = 'queued' ORDER BY score DESC, first_seen_at ASC LIMIT ?1`)
    .bind(slots)
    .all<AlertRow>();

  let count = 0;
  for (const job of results) {
    const msg = await tg.sendMessage(chatId, formatAlert(job, now), alertButtons(job));
    await db
      .prepare("UPDATE jobs SET alert_status = 'sent', alerted_at = ?1, telegram_message_id = ?2 WHERE id = ?3")
      .bind(now.toISOString(), msg.message_id, job.id)
      .run();
    count++;
  }
  return count;
}

/**
 * Once a day at the start of the alert window: Tier 3 matches, plus jobs that
 * scored over the bar but fit no target tier, plus any feed that keeps failing.
 */
export async function maybeSendDigest(
  db: D1Database,
  tg: Telegram,
  chatId: string,
  t: Targeting,
  now: Date,
): Promise<boolean> {
  if (!inWindow(now, t.alerts.timezone, t.alerts.window_local)) return false;
  const today = localTime(now, t.alerts.timezone).date;
  const last = await db.prepare("SELECT value FROM meta WHERE key = 'last_digest_date'").first<{ value: string }>();
  if (last?.value === today) return false;

  const { results: jobs } = await db
    .prepare(`SELECT ${ALERT_COLUMNS} FROM jobs WHERE alert_status = 'digest' AND closed_at IS NULL ORDER BY score DESC LIMIT 15`)
    .all<AlertRow>();
  const { results: broken } = await db
    .prepare("SELECT company_key, fail_count, last_error FROM company_state WHERE fail_count >= 5 ORDER BY fail_count DESC LIMIT 10")
    .all<{ company_key: string; fail_count: number; last_error: string | null }>();

  const lines: string[] = [];
  if (jobs.length) {
    lines.push(`<b>Daily digest: ${jobs.length} match${jobs.length === 1 ? "" : "es"} outside live alerts</b>`);
    for (const j of jobs) {
      const kind = j.tier === 0 ? "no target tier" : (t.tiers.find((x) => x.id === j.tier)?.name ?? `tier ${j.tier}`);
      lines.push(
        `• <a href="${escapeHtml(j.url)}">${escapeHtml(j.title)}</a>, ${escapeHtml(j.company_name)} (score ${j.score}, ${escapeHtml(kind)})`,
      );
    }
  }
  if (broken.length) {
    lines.push("", "<b>Feeds failing (check the slug):</b>");
    for (const b of broken) lines.push(feedFailLine(b));
  }

  if (lines.length) await tg.sendMessage(chatId, lines.join("\n"));
  const stmts = [
    db
      .prepare("INSERT INTO meta (key, value) VALUES ('last_digest_date', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1")
      .bind(today),
  ];
  if (jobs.length) {
    stmts.push(
      db
        .prepare(`UPDATE jobs SET alert_status = 'digest_sent', alerted_at = ?1 WHERE id IN (${jobs.map((_, i) => `?${i + 2}`).join(",")})`)
        .bind(now.toISOString(), ...jobs.map((j) => j.id)),
    );
  }
  await db.batch(stmts);
  return true;
}
