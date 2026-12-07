import type { Targeting } from "./config";
import { checkRules } from "./rules";
import { fetchCompany } from "./sources";
import { companyKey, type Company, type FetchedJob } from "./types";

/**
 * Every company is polled about once per this many cron runs (minutes).
 * The cron still ticks every minute so alerts, digest and recap stay on time.
 */
export const POLL_CYCLE_RUNS = 10;
const FETCH_CONCURRENCY = 8;
const REPOST_WINDOW_DAYS = 30;

interface StateRow {
  company_key: string;
  seeded_at: string | null;
  last_polled_at: string | null;
  fail_count?: number | null;
}

/** After a failure, wait this long before trying again; it doubles with each failure in a row. */
export const BACKOFF_BASE_MINUTES = 15;
export const BACKOFF_MAX_MINUTES = 6 * 60;

/**
 * Minutes to wait before polling a board that has failed `fails` times in a row.
 * A board that answers 429 "too many requests" is asking us to slow down, and
 * retrying every cycle keeps us throttled.
 */
export function backoffMinutes(fails: number | null | undefined): number {
  if (!fails || fails <= 0) return 0;
  return Math.min(BACKOFF_MAX_MINUTES, BACKOFF_BASE_MINUTES * 2 ** Math.min(fails - 1, 10));
}

/** Companies never polled come first, then the ones polled longest ago. */
export function pickBatch(
  all: Company[],
  states: Map<string, StateRow>,
  runs = POLL_CYCLE_RUNS,
  now: Date = new Date(),
): Company[] {
  const size = Math.max(1, Math.ceil(all.length / runs));
  return all
    .filter((c) => {
      const state = states.get(companyKey(c));
      const last = state?.last_polled_at;
      if (!last) return true;
      const wait = Math.max(c.min_interval_minutes ?? 0, backoffMinutes(state?.fail_count));
      return !wait || now.getTime() - Date.parse(last) >= wait * 60000;
    })
    .sort((a, b) => {
      const pa = states.get(companyKey(a))?.last_polled_at ?? "";
      const pb = states.get(companyKey(b))?.last_polled_at ?? "";
      return pa < pb ? -1 : pa > pb ? 1 : 0;
    })
    .slice(0, size);
}

export interface PollSummary {
  polled: number;
  failed: number;
  newJobs: number;
  passedRules: number;
}

export async function pollBatch(
  db: D1Database,
  all: Company[],
  t: Targeting,
  now: Date,
  f: typeof fetch = fetch,
): Promise<PollSummary> {
  const { results } = await db.prepare("SELECT company_key, seeded_at, last_polled_at, fail_count FROM company_state").all<StateRow>();
  const states = new Map(results.map((r) => [r.company_key, r]));
  const batch = pickBatch(all, states, POLL_CYCLE_RUNS, now);
  const summary: PollSummary = { polled: 0, failed: 0, newJobs: 0, passedRules: 0 };

  for (let i = 0; i < batch.length; i += FETCH_CONCURRENCY) {
    const chunk = batch.slice(i, i + FETCH_CONCURRENCY);
    const settled = await Promise.allSettled(chunk.map((c) => fetchCompany(c, f)));
    for (let j = 0; j < chunk.length; j++) {
      const company = chunk[j];
      const r = settled[j];
      summary.polled++;
      if (r.status === "rejected") {
        summary.failed++;
        await recordFailure(db, company, now, String(r.reason));
        continue;
      }
      const seeding = !states.get(companyKey(company))?.seeded_at;
      // One bad posting or board must not stop the rest of the batch (or stall
      // the batch forever, since a company that throws is never marked polled).
      try {
        const s = await applyCompanyJobs(db, company, r.value, t, now, seeding);
        summary.newJobs += s.newJobs;
        summary.passedRules += s.passedRules;
      } catch (err) {
        summary.failed++;
        await recordFailure(db, company, now, `apply: ${String(err)}`);
      }
    }
  }
  return summary;
}

async function recordFailure(db: D1Database, c: Company, now: Date, error: string) {
  await db
    .prepare(
      `INSERT INTO company_state (company_key, last_polled_at, fail_count, last_error) VALUES (?1, ?2, 1, ?3)
       ON CONFLICT(company_key) DO UPDATE SET last_polled_at = ?2, fail_count = fail_count + 1, last_error = ?3`,
    )
    .bind(companyKey(c), now.toISOString(), error.slice(0, 500))
    .run();
}

/**
 * Diffs one company's current postings against what we have stored.
 * On the first successful poll (seeding) every posting is stored as seeded
 * and never alerted, so only jobs that appear after we start watching count.
 */
export async function applyCompanyJobs(
  db: D1Database,
  company: Company,
  jobs: FetchedJob[],
  t: Targeting,
  now: Date,
  seeding: boolean,
): Promise<{ newJobs: number; passedRules: number }> {
  const key = companyKey(company);
  const nowIso = now.toISOString();
  const { results: existing } = await db
    .prepare("SELECT job_key FROM jobs WHERE company_key = ?1")
    .bind(key)
    .all<{ job_key: string }>();
  const known = new Set(existing.map((r) => r.job_key));
  const repostSince = new Date(now.getTime() - REPOST_WINDOW_DAYS * 864e5).toISOString();

  const stmts: D1PreparedStatement[] = [];
  let newJobs = 0;
  let passedRules = 0;

  for (let job of jobs) {
    // Boards occasionally return entries without a title; skip them, and
    // treat a missing location as unknown rather than crashing the rules.
    if (!job?.title || job.atsId === undefined) continue;
    if (typeof job.location !== "string") job = { ...job, location: "" };
    const jobKey = `${key}:${job.atsId}`;
    if (known.has(jobKey)) {
      stmts.push(
        db.prepare("UPDATE jobs SET last_seen_at = ?1, closed_at = NULL WHERE job_key = ?2").bind(nowIso, jobKey),
      );
      continue;
    }
    known.add(jobKey);

    let ruleStatus = "skip";
    let ruleReason = "existed before we started watching";
    let needsRelocation = 0;
    if (!seeding) {
      const rule = checkRules(job, company, t);
      newJobs++;
      ruleStatus = rule.status;
      ruleReason = rule.reason;
      needsRelocation = rule.needsRelocation ? 1 : 0;
      if (rule.status === "pass") passedRules++;
    }

    stmts.push(
      db
        .prepare(
          `INSERT INTO jobs (job_key, company_key, company_name, title, location, remote, url, description,
             pay_min, pay_max, source_posted_at, first_seen_at, last_seen_at, seeded, repost_of,
             rule_status, rule_reason, needs_relocation)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12, ?13,
             (SELECT id FROM jobs WHERE company_key = ?2 AND lower(title) = lower(?4)
                AND closed_at IS NOT NULL AND closed_at > ?14 ORDER BY id DESC LIMIT 1),
             ?15, ?16, ?17)`,
        )
        .bind(
          jobKey,
          key,
          job.companyName ?? company.name,
          job.title,
          job.location,
          job.remote ? 1 : 0,
          job.url,
          job.description ?? null,
          job.payMin ?? null,
          job.payMax ?? null,
          job.postedAt ?? null,
          nowIso,
          seeding ? 1 : 0,
          repostSince,
          ruleStatus,
          ruleReason,
          needsRelocation,
        ),
    );
  }

  // Anything not seen in this successful poll has been taken down.
  stmts.push(
    db
      .prepare("UPDATE jobs SET closed_at = ?1 WHERE company_key = ?2 AND closed_at IS NULL AND last_seen_at < ?1")
      .bind(nowIso, key),
  );
  stmts.push(
    db
      .prepare(
        `INSERT INTO company_state (company_key, seeded_at, last_polled_at, last_ok_at, fail_count)
         VALUES (?1, ?2, ?2, ?2, 0)
         ON CONFLICT(company_key) DO UPDATE SET seeded_at = COALESCE(seeded_at, ?2),
           last_polled_at = ?2, last_ok_at = ?2, fail_count = 0, last_error = NULL`,
      )
      .bind(key, nowIso),
  );

  await db.batch(stmts);
  return { newJobs, passedRules };
}
