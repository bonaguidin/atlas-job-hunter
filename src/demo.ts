import { ALERT_COLUMNS, alertButtons, formatAlert, type AlertRow } from "./alerts";
import type { Targeting } from "./config";
import { checkRules } from "./rules";
import { scoreRows, type PendingRow, type Scorer } from "./score";
import type { Telegram } from "./telegram";
import { companyKey, type Company } from "./types";

interface SeededRow {
  id: number;
  company_key: string;
  title: string;
  location: string | null;
  remote: number;
  url: string;
  pay_min: number | null;
  pay_max: number | null;
}

/**
 * /demo: picks a few already-posted jobs that pass the rules, scores them,
 * and sends the best `send` to Telegram right away, outside the alert window.
 * Each one is labeled as a demo so it isn't mistaken for a fresh posting.
 */
export async function runDemo(
  db: D1Database,
  tg: Telegram,
  chatId: string,
  scorer: Scorer,
  companies: Company[],
  t: Targeting,
  now: Date,
  f: typeof fetch = fetch,
  { pool = 3, send = 2 } = {},
): Promise<number> {
  const byKey = new Map(companies.map((c) => [companyKey(c), c]));
  const { results } = await db
    .prepare(
      `SELECT id, company_key, title, location, remote, url, pay_min, pay_max FROM jobs
       WHERE seeded = 1 AND closed_at IS NULL AND score IS NULL`,
    )
    .all<SeededRow>();

  const passing: { row: SeededRow; needsRelocation: boolean }[] = [];
  for (const row of results) {
    const company = byKey.get(row.company_key);
    if (!company) continue;
    const r = checkRules(
      {
        atsId: String(row.id),
        title: row.title,
        location: row.location ?? "",
        remote: row.remote === 1,
        url: row.url,
        payMin: row.pay_min ?? undefined,
        payMax: row.pay_max ?? undefined,
      },
      company,
      t,
    );
    if (r.status === "pass") passing.push({ row, needsRelocation: !!r.needsRelocation });
  }
  if (passing.length === 0) return 0;

  // Random sample so repeated /demo calls show different jobs.
  for (let i = passing.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [passing[i], passing[j]] = [passing[j], passing[i]];
  }
  const picked = passing.slice(0, pool);
  const ids = picked.map((p) => p.row.id);
  const marks = ids.map((_, i) => `?${i + 1}`).join(", ");

  await db.batch(
    picked.map((p) =>
      db
        .prepare("UPDATE jobs SET rule_status = 'pass', needs_relocation = ?1 WHERE id = ?2")
        .bind(p.needsRelocation ? 1 : 0, p.row.id),
    ),
  );
  const { results: rows } = await db
    .prepare(
      `SELECT id, job_key, company_name, title, location, description, pay_min, pay_max, needs_relocation
       FROM jobs WHERE id IN (${marks})`,
    )
    .bind(...ids)
    .all<PendingRow>();
  // In parallel: Workers allow about 30 seconds of background work after replying.
  await Promise.all(rows.map((row) => scoreRows(db, scorer, [row], now, f, t)));

  const { results: scored } = await db
    .prepare(`SELECT ${ALERT_COLUMNS} FROM jobs WHERE id IN (${marks}) AND score IS NOT NULL ORDER BY score DESC`)
    .bind(...ids)
    .all<AlertRow>();

  let sent = 0;
  for (const job of scored.slice(0, send)) {
    const text = `🧪 <b>Demo</b>: an already-posted job, scored just now. Real alerts are new postings only.\n\n${formatAlert(job, now)}`;
    const msg = await tg.sendMessage(chatId, text, alertButtons(job));
    await db
      .prepare("UPDATE jobs SET alert_status = 'demo', alerted_at = ?1, telegram_message_id = ?2 WHERE id = ?3")
      .bind(now.toISOString(), msg.message_id, job.id)
      .run();
    sent++;
  }
  return sent;
}
