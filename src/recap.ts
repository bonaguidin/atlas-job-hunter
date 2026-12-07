import type { Targeting } from "./config";
import { escapeHtml, type Telegram } from "./telegram";
import { localTime } from "./time";

interface Stats {
  found: number;
  passed: number;
  scored: number;
  over_bar: number;
  alerted: number;
  digested: number;
}

/** Minutes before the window closes when the recap goes out. */
const RECAP_LEAD_MINUTES = 5;

/**
 * Once a day, just before the alert window closes: what Atlas saw in the
 * last 24 hours, so a quiet day reads as "nothing good yet", not "broken".
 */
export async function maybeSendRecap(
  db: D1Database,
  tg: Telegram,
  chatId: string,
  t: Targeting,
  now: Date,
  opts: { force?: boolean } = {},
): Promise<boolean> {
  const tz = t.alerts.timezone;
  const { hour, minute, date } = localTime(now, tz);
  const [eh, em] = t.alerts.window_local[1].split(":").map(Number);
  const nowMin = hour * 60 + minute;
  const end = eh * 60 + (em ?? 0);
  // From a few minutes before the window closes until midnight, so a run that
  // fails or is skipped in the first minutes still sends that evening's recap.
  // force (the /recap command) sends at any time.
  if (!opts.force) {
    if (nowMin < end - RECAP_LEAD_MINUTES) return false;
    const last = await db.prepare("SELECT value FROM meta WHERE key = 'last_recap_date'").first<{ value: string }>();
    if (last?.value === date) return false;
  }

  const since = new Date(now.getTime() - 864e5).toISOString();
  const stats = await db
    .prepare(
      `SELECT COUNT(*) AS found,
              COALESCE(SUM(rule_status = 'pass'), 0) AS passed,
              COALESCE(SUM(score IS NOT NULL), 0) AS scored,
              COALESCE(SUM(score >= ?2), 0) AS over_bar,
              COALESCE(SUM(alert_status IN ('sent', 'queued')), 0) AS alerted,
              COALESCE(SUM(alert_status IN ('digest', 'digest_sent')), 0) AS digested
       FROM jobs WHERE seeded = 0 AND first_seen_at > ?1`,
    )
    .bind(since, t.alerts.min_score)
    .first<Stats>();
  // Why postings were dropped, grouped by the start of the reason ("location ...", "title excludes ...").
  const { results: drops } = await db
    .prepare(
      `SELECT CASE
                WHEN rule_reason LIKE 'title excludes%' THEN 'excluded title'
                WHEN rule_reason LIKE 'location%' THEN 'location'
                WHEN rule_reason LIKE 'duplicate%' THEN 'duplicate'
                WHEN rule_reason LIKE 'pay%' THEN 'pay under floor'
                WHEN rule_reason LIKE 'industry%' THEN 'industry'
                ELSE 'other' END AS why,
              COUNT(*) AS n
       FROM jobs WHERE seeded = 0 AND rule_status = 'fail' AND first_seen_at > ?1
       GROUP BY why ORDER BY n DESC LIMIT 4`,
    )
    .bind(since)
    .all<{ why: string; n: number }>();
  const best = await db
    .prepare(
      `SELECT title, company_name, url, score FROM jobs
       WHERE seeded = 0 AND first_seen_at > ?1 AND score IS NOT NULL ORDER BY score DESC LIMIT 1`,
    )
    .bind(since)
    .first<{ title: string; company_name: string; url: string; score: number }>();

  const s = stats ?? { found: 0, passed: 0, scored: 0, over_bar: 0, alerted: 0, digested: 0 };
  const lines = [
    "<b>Today's recap</b>",
    `New postings found: ${s.found}`,
    `Passed your filters: ${s.passed}` +
      (drops.length ? ` (dropped: ${drops.map((d) => `${d.why} ${d.n}`).join(", ")})` : ""),
    `Scored: ${s.scored} · ${t.alerts.min_score}+: ${s.over_bar}`,
    `Alerted: ${s.alerted} · Digest: ${s.digested}`,
  ];
  if (best) {
    lines.push(
      `Best match: <a href="${escapeHtml(best.url)}">${escapeHtml(best.title)}</a>, ${escapeHtml(best.company_name)} (score ${best.score})`,
    );
  }
  await tg.sendMessage(chatId, lines.join("\n"));
  await db
    .prepare("INSERT INTO meta (key, value) VALUES ('last_recap_date', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1")
    .bind(date)
    .run();
  return true;
}
