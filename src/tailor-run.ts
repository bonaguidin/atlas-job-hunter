import { resumeMarkdown } from "./config";
import { renderDocx } from "./render-docx";
import { renderPdf } from "./render-pdf";
import { buildBlocks, fileStem } from "./resume-doc";
import { fetchGreenhouseDetail } from "./sources/greenhouse";
import {
  buildTailorSystem,
  checkTailored,
  dropBadLines,
  facts as defaultFacts,
  frame as defaultFrame,
  tailorUserPrompt,
  type Fact,
  type Frame,
  type Tailored,
  type Tailorer,
} from "./tailor";

/** The candidate's resume frame, fact bank and baseline resume. Tests pass their own. */
export interface TailorProfile {
  frame: Frame;
  facts: Fact[];
  baseline: string;
}

const defaultProfile = (): TailorProfile => ({ frame: defaultFrame, facts: defaultFacts, baseline: resumeMarkdown });
import { escapeHtml, type Telegram } from "./telegram";

const MAX_ATTEMPTS = 3;
/** A "working" job older than this is assumed lost (the run died) and retried. */
const STALE_MINUTES = 6;

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Queues a job for tailoring. Returns false when it is already queued or
 * being worked on, so a double tap doesn't pay for two resumes.
 */
export async function requestTailor(db: D1Database, jobId: number, now: Date): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE jobs SET tailor_status = 'queued', tailor_requested_at = ?1, tailor_attempts = 0, tailor_error = NULL
       WHERE id = ?2 AND (tailor_status IS NULL OR tailor_status IN ('done', 'failed'))`,
    )
    .bind(now.toISOString(), jobId)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

interface ClaimedJob {
  id: number;
  job_key: string;
  company_name: string;
  title: string;
  location: string | null;
  description: string | null;
  url: string;
  tailor_attempts: number;
}

/** Atomically takes the oldest waiting job, so overlapping cron runs never both take it. */
async function claimNext(db: D1Database, now: Date): Promise<ClaimedJob | null> {
  const stale = new Date(now.getTime() - STALE_MINUTES * 60e3).toISOString();
  return db
    .prepare(
      `UPDATE jobs SET tailor_status = 'working', tailor_started_at = ?1, tailor_attempts = tailor_attempts + 1
       WHERE id = (
         SELECT id FROM jobs
         WHERE tailor_attempts < ?3 AND (tailor_status = 'queued' OR (tailor_status = 'working' AND tailor_started_at < ?2))
         ORDER BY tailor_requested_at LIMIT 1)
       RETURNING id, job_key, company_name, title, location, description, url, tailor_attempts`,
    )
    .bind(now.toISOString(), stale, MAX_ATTEMPTS)
    .first<ClaimedJob>();
}

export interface TailorResult {
  tailored: Tailored;
  /** Check failures that survived the retry; those lines were dropped. */
  problems: string[];
  pdf: Uint8Array;
  docx: Uint8Array;
  pages: number;
  fontSize: number;
}

/**
 * Asks the model for a tailored resume, checks every line against the fact
 * bank, and renders it. One retry with the problems listed if the checks fail,
 * and one more if it runs past a page.
 */
export async function tailorResume(
  job: { company_name: string; title: string; location: string | null; description: string | null },
  tailorer: Tailorer,
  profile: TailorProfile = defaultProfile(),
): Promise<TailorResult> {
  const { frame, facts } = profile;
  const check = (t: Tailored) => checkTailored(t, frame, facts);
  const drop = (t: Tailored) => dropBadLines(t, frame, facts);
  const blocks = (t: Tailored) => buildBlocks(t, frame);
  const system = buildTailorSystem(frame, facts, profile.baseline);
  let tailored = await tailorer(system, tailorUserPrompt(job));
  let problems = check(tailored);
  if (problems.length) {
    tailored = await tailorer(system, tailorUserPrompt(job, problems.map((p) => `- ${p}`).join("\n")));
    problems = check(tailored);
  }
  if (problems.length) tailored = drop(tailored);

  const title = `${frame.name} resume: ${job.title}, ${job.company_name}`;
  let pdf = await renderPdf(blocks(tailored), title);
  if (pdf.pages > 1) {
    const shorter = await tailorer(
      system,
      tailorUserPrompt(
        job,
        `- It runs about ${pdf.overflowLines} lines past one page even at the smallest font. Cut the weakest bullets or shorten lines until it is at least ${pdf.overflowLines + 2} lines shorter.`,
      ),
    );
    const p2 = check(shorter);
    const candidate = p2.length ? drop(shorter) : shorter;
    const pdf2 = await renderPdf(blocks(candidate), title);
    if (pdf2.pages <= pdf.pages) {
      tailored = candidate;
      problems = p2;
      pdf = pdf2;
    }
  }
  const docx = await renderDocx(blocks(tailored), pdf.fontSize, title);
  return { tailored, problems, pdf: pdf.bytes, docx, pages: pdf.pages, fontSize: pdf.fontSize };
}

function notesMessage(job: ClaimedJob, r: TailorResult): string {
  const list = (items: string[]) => items.slice(0, 4).map((x) => `• ${escapeHtml(x)}`).join("\n");
  const n = r.tailored.notes;
  const parts = [`<b>Tailored for ${escapeHtml(job.title)}, ${escapeHtml(job.company_name)}</b>`];
  if (n.emphasis.length) parts.push(`<b>Leads with</b>\n${list(n.emphasis)}`);
  if (n.gaps.length) parts.push(`<b>The posting asks for, and your fact bank can't back up</b>\n${list(n.gaps)}`);
  if (n.facts_to_confirm.length) parts.push(`<b>Would help once you confirm it in the fact bank</b>\n${list(n.facts_to_confirm)}`);
  if (r.problems.length) {
    parts.push(`⚠️ ${r.problems.length} line${r.problems.length === 1 ? "" : "s"} failed the fact check twice and ${r.problems.length === 1 ? "was" : "were"} left out. Skim it before sending.`);
  }
  if (r.pages > 1) parts.push("⚠️ This one runs past a page. Trim it in the Word file before sending.");
  return parts.join("\n\n");
}

/**
 * Takes one waiting job, tailors it and sends the files to Telegram.
 * Returns the number of resumes sent (0 or 1).
 */
export async function processTailorQueue(
  db: D1Database,
  tg: Telegram,
  chatId: string,
  tailorer: Tailorer,
  model: string,
  now: Date,
  f: typeof fetch = fetch,
  profile: TailorProfile = defaultProfile(),
): Promise<number> {
  // Give up on jobs that keep failing, and say so once.
  const { results: dead } = await db
    .prepare(
      `UPDATE jobs SET tailor_status = 'failed'
       WHERE tailor_status IN ('queued', 'working') AND tailor_attempts >= ?1
         AND (tailor_status = 'queued' OR tailor_started_at < ?2)
       RETURNING title, company_name, tailor_error`,
    )
    .bind(MAX_ATTEMPTS, new Date(now.getTime() - STALE_MINUTES * 60e3).toISOString())
    .all<{ title: string; company_name: string; tailor_error: string | null }>();
  for (const d of dead) {
    await tg.sendMessage(
      chatId,
      `Couldn't tailor the resume for ${escapeHtml(d.title)}, ${escapeHtml(d.company_name)} after ${MAX_ATTEMPTS} tries.` +
        (d.tailor_error ? `\n<code>${escapeHtml(d.tailor_error.slice(0, 300))}</code>` : ""),
    );
  }

  const job = await claimNext(db, now);
  if (!job) return 0;
  try {
    if (!job.description && job.job_key.startsWith("greenhouse:")) {
      const [, slug, atsId] = job.job_key.split(":");
      job.description = (await fetchGreenhouseDetail(slug, atsId, f)).description ?? null;
    }
    const r = await tailorResume(job, tailorer, profile);
    const stem = fileStem(profile.frame.name, job.company_name, job.title);
    await tg.sendDocument(chatId, `${stem}.pdf`, r.pdf, PDF, `Resume for <b>${escapeHtml(job.title)}</b>, ${escapeHtml(job.company_name)}`);
    await tg.sendDocument(chatId, `${stem}.docx`, r.docx, DOCX, "Word version, for edits");
    await tg.sendMessage(chatId, notesMessage(job, r), {
      inline_keyboard: [[{ text: "Open posting", url: job.url }, { text: "Tailor again", callback_data: `tailor:${job.id}` }]],
    });
    await db.batch([
      db
        .prepare(
          "INSERT INTO tailored_resumes (job_id, created_at, model, content, problems, font_size, pages) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )
        .bind(job.id, now.toISOString(), model, JSON.stringify(r.tailored), r.problems.length ? JSON.stringify(r.problems) : null, r.fontSize, r.pages),
      db.prepare("UPDATE jobs SET tailor_status = 'done', tailor_error = NULL WHERE id = ?1").bind(job.id),
    ]);
    return 1;
  } catch (err) {
    // Back in the queue for the next run, until MAX_ATTEMPTS.
    await db
      .prepare("UPDATE jobs SET tailor_status = 'queued', tailor_error = ?1 WHERE id = ?2")
      .bind(String(err).slice(0, 500), job.id)
      .run();
    throw err;
  }
}
