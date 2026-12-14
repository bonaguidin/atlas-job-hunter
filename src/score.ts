import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { ClaudeBlocked, claudeProblem } from "./claude-health";
import { resumeMarkdown, targeting, type Targeting } from "./config";
import { fetchGreenhouseDetail } from "./sources/greenhouse";
import { fetchSmartRecruitersDetail } from "./sources/smartrecruiters";
import type { Env } from "./types";

/** What Claude returns for one job. */
export const ScoreSchema = z.object({
  fit_score: z.number().int().min(0).max(100),
  tier: z.number().int().min(0).max(3),
  excluded_industry: z.boolean(),
  degree_required: z.boolean(),
  reason: z.string(),
  // Breakdown, kept so you can see why a job scored what it did. Optional so
  // test doubles still parse.
  duties_fit: z.number().int().min(0).max(10).optional(),
  years_required: z.number().int().min(0).max(40).optional(),
  level_fit: z.enum(["at_or_below", "stretch", "well_beyond"]).optional(),
});
export type ModelScore = z.infer<typeof ScoreSchema>;

const JSON_SCHEMA = {
  type: "object",
  properties: {
    fit_score: { type: "integer", description: "0 to 100: how worth applying this job is for the candidate, per the scoring guide" },
    tier: { type: "integer", enum: [0, 1, 2, 3], description: "Target tier the role belongs to, 0 if none" },
    excluded_industry: { type: "boolean", description: "True if the employer's business is in one of the excluded industries" },
    degree_required: {
      type: "boolean",
      description: "True if the posting requires a degree with no 'or equivalent experience' alternative",
    },
    reason: { type: "string", description: "One sentence, under 25 words, on why this score" },
    duties_fit: { type: "integer", description: "0 to 10: how much of the day-to-day work the candidate has done or could pick up quickly, ignoring level and title" },
    years_required: { type: "integer", description: "Years of experience the posting asks for, 0 if not stated" },
    level_fit: {
      type: "string",
      enum: ["at_or_below", "stretch", "well_beyond"],
      description: "How the role's seniority compares with the candidate's: at or below their level, a stretch, or well beyond it",
    },
  },
  required: ["fit_score", "tier", "excluded_industry", "degree_required", "reason", "duties_fit", "years_required", "level_fit"],
  additionalProperties: false,
} as const;

export function buildSystemPrompt(t: Targeting, resume: string): string {
  const name = t.candidate.name;
  const tiers = t.tiers
    .map((x) => `Tier ${x.id}, ${x.name}: work like ${x.example_titles.join(", ")}`)
    .join("\n");
  const excluded = t.exclude_industries.length ? t.exclude_industries.join(", ") : "none";
  return `You score job postings for one candidate, ${name}. Read the job description and judge how well ${name} fits the work it describes. Titles are only hints; the duties matter.

${name}'s resume:
<resume>
${resume}
</resume>

Facts that matter for fit:
${t.candidate.facts.map((f) => `- ${f}`).join("\n")}

Target tiers:
${tiers}
Tier 0 means the role fits none of these.

The question fit_score answers: is this job worth ${name}'s time to apply to? Weigh how much of the work they have already done or could pick up quickly, and how realistic an interview is once they apply (plus a direct note to the hiring manager when a degree or title screen is in the way).

Scoring guide for fit_score:
- 85 to 100: strong candidate. The duties line up with work they have done; they would likely get an interview.
- 70 to 84: worth applying. Most duties fit and they have a realistic shot, even if they lack one or two stated requirements.
- 55 to 69: a long shot worth considering. Real overlap, but a notable gap (a core skill they lack, or experience well beyond theirs).
- 30 to 54: unlikely. A core requirement they clearly lack, or the overlap is thin.
- 0 to 29: a different field, or far more senior.
Title: how close the job title is to the target titles matters a little (it affects whether the application gets past a title screen), but the duties matter far more. Move the score by a few points at most for title alone.
Degree and years: "degree or equivalent experience" counts as met. A preferred degree is not a gap. Treat years of experience as a soft requirement unless the role is clearly far beyond ${name}'s level.
Short descriptions: judge from what is there and do not mark the job down just because details are missing.
Ignore pay and location: they are handled separately.
Set degree_required to true when the posting requires a degree with no equivalent-experience alternative; score the fit as if it were waived, because ${name} can reach out to the hiring manager directly.
Excluded industries: ${excluded}. Set excluded_industry to true if the employer's business is in one of them.`;
}

/**
 * Deterministic pay adjustment on top of the model's fit score. Pay below the
 * target range lowers the score; pay above it adds nothing, because a high
 * salary usually means a more senior job, not a better fit.
 */
export function payAdjustment(t: Targeting, payMin: number | null, payMax: number | null): number {
  if (payMin == null || payMax == null) return 0;
  const [lo] = t.pay.target_usd_year;
  if (payMax < t.pay.floor_usd_year) return -100;
  if (payMax >= lo) return 0;
  return -10;
}

export type AlertRoute = "queued" | "digest" | "none";

/** Where a scored job goes: a live alert, the daily digest, or nowhere. */
export function routeJob(
  t: Targeting,
  finalScore: number,
  tier: number,
  needsRelocation: boolean,
): AlertRoute {
  if (finalScore < t.alerts.min_score) return "none";
  if (needsRelocation && finalScore < (t.alerts.relocation_min ?? 90)) return "none";
  // Scored well but fits no target tier: worth seeing, not worth a ping.
  if (tier === 0) return "digest";
  const tierCfg = t.tiers.find((x) => x.id === tier);
  return tierCfg?.alert === "daily_digest" ? "digest" : "queued";
}

/** The model's fit score with the excluded-industry rule and pay adjustment applied, 0 to 100. */
export function adjustScore(t: Targeting, r: ModelScore, payMin: number | null, payMax: number | null): number {
  const adjusted = r.excluded_industry ? 0 : r.fit_score + payAdjustment(t, payMin, payMax);
  return Math.max(0, Math.min(100, adjusted));
}

export interface PendingRow {
  id: number;
  job_key: string;
  company_name: string;
  title: string;
  location: string | null;
  description: string | null;
  pay_min: number | null;
  pay_max: number | null;
  needs_relocation: number;
}

export interface Scorer {
  (system: string, jobText: string): Promise<ModelScore>;
}

export function claudeScorer(env: Env, model: string = env.SCORING_MODEL): Scorer {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  return async (system, jobText) => {
    const response = await client.messages.create({
      model,
      max_tokens: 4000,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: jobText }],
      output_config: { effort: "low", format: { type: "json_schema", schema: JSON_SCHEMA } },
    });
    if (response.stop_reason === "refusal") throw new Error("model declined to score");
    const text = response.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") throw new Error(`no text block (stop_reason ${response.stop_reason})`);
    return ScoreSchema.parse(JSON.parse(text.text));
  };
}

function jobPrompt(row: PendingRow, description: string): string {
  return `Company: ${row.company_name}
Title: ${row.title}
Location: ${row.location ?? "not stated"}

Job description:
<job>
${description}
</job>`;
}

/** Jobs older than this are left unscored: alerts for them would expire anyway. */
export const SCORE_WINDOW_HOURS = 72;

/**
 * Scores up to `limit` rule-passing jobs from the last SCORE_WINDOW_HOURS,
 * local and remote jobs before ones that need a move, newest first.
 */
export async function scorePending(
  db: D1Database,
  scorer: Scorer,
  limit: number,
  now: Date,
  f: typeof fetch = fetch,
  t: Targeting = targeting,
): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT id, job_key, company_name, title, location, description, pay_min, pay_max, needs_relocation
       FROM jobs WHERE rule_status = 'pass' AND score IS NULL AND score_attempts < 3 AND closed_at IS NULL
         AND first_seen_at > ?2
       ORDER BY needs_relocation ASC, first_seen_at DESC LIMIT ?1`,
    )
    .bind(limit, new Date(now.getTime() - SCORE_WINDOW_HOURS * 36e5).toISOString())
    .all<PendingRow>();

  return scoreRows(db, scorer, results, now, f, t);
}

/** Scores the given rows and stores score, tier, reason and alert route. */
export async function scoreRows(
  db: D1Database,
  scorer: Scorer,
  rows: PendingRow[],
  now: Date,
  f: typeof fetch = fetch,
  t: Targeting = targeting,
): Promise<number> {
  const system = buildSystemPrompt(t, resumeMarkdown);
  let scored = 0;
  for (const row of rows) {
    try {
      let { description, pay_min, pay_max } = row;
      if (!description && row.job_key.startsWith("greenhouse:")) {
        const [, slug, atsId] = row.job_key.split(":");
        const detail = await fetchGreenhouseDetail(slug, atsId, f);
        description = detail.description;
        pay_min = detail.payMin ?? null;
        pay_max = detail.payMax ?? null;
      } else if (!description && row.job_key.startsWith("smartrecruiters:")) {
        const [, companyId, postingId] = row.job_key.split(":");
        description = await fetchSmartRecruitersDetail(companyId, postingId, f);
      }
      const prompt = jobPrompt(row, description ?? "(no description available)");

      const result = await scorer(system, prompt);
      const finalScore = adjustScore(t, result, pay_min, pay_max);
      const route = routeJob(t, finalScore, result.tier, row.needs_relocation === 1);
      await db
        .prepare(
          `UPDATE jobs SET description = ?1, pay_min = ?2, pay_max = ?3, score = ?4, tier = ?5,
             score_reason = ?6, alert_status = ?7, scored_at = ?8, score_error = NULL, degree_required = ?10,
             duties_fit = ?11, years_required = ?12, level_fit = ?13 WHERE id = ?9`,
        )
        .bind(description, pay_min, pay_max, finalScore, result.tier, result.reason, route, now.toISOString(), row.id,
          result.degree_required ? 1 : 0, result.duties_fit ?? null, result.years_required ?? null, result.level_fit ?? null)
        .run();
      scored++;
    } catch (err) {
      // Out of credits or a bad key: every job would fail the same way, so stop
      // without using up their retries. The caller sends a warning.
      const problem = claudeProblem(err);
      if (problem) throw new ClaudeBlocked(problem, err);
      await db
        .prepare("UPDATE jobs SET score_error = ?1, score_attempts = score_attempts + 1 WHERE id = ?2")
        .bind(String(err).slice(0, 500), row.id)
        .run();
    }
  }
  return scored;
}
