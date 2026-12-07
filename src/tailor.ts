import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import tailorJson from "./generated/tailor.json";
import type { Env } from "./types";

/** One row of profile/fact_bank.md. */
export interface Fact {
  id: string;
  section: string;
  text: string;
  status: string;
  best_for: string;
  usable: boolean;
}

/** profile/resume_frame.yaml: the parts of the resume the model never writes. */
export interface Frame {
  name: string;
  contact: string[];
  roles: {
    id: string;
    org: string;
    title: string;
    dates: string;
    fact_sections: string[];
    /** [fewest, most] bullets for this role. */
    bullets?: [number, number];
  }[];
  projects: { id: string; name: string; detail: string }[];
  /** Printed as written. Empty means no degree: tailoring never mentions one. */
  education?: string[];
  skills: Record<string, string[]>;
  certifications: string[];
  /** What to lead with for different kinds of jobs. */
  lead_with?: string;
}

export const frame = (tailorJson as unknown as { frame: Frame }).frame;
export const facts = (tailorJson as unknown as { facts: Fact[] }).facts;

/** What the model returns: choices and wording only, every claim tied to fact ids. */
export const TailoredSchema = z.object({
  summary: z.string(),
  experience: z.array(
    z.object({
      role_id: z.string(),
      bullets: z.array(z.object({ text: z.string(), fact_ids: z.array(z.string()) })),
    }),
  ),
  projects: z.array(z.object({ project_id: z.string(), text: z.string(), fact_ids: z.array(z.string()) })),
  recognition: z.array(z.object({ text: z.string(), fact_ids: z.array(z.string()) })),
  skills: z.array(z.object({ category: z.string(), items: z.array(z.string()) })),
  certifications: z.array(z.string()),
  notes: z.object({
    emphasis: z.array(z.string()),
    gaps: z.array(z.string()),
    facts_to_confirm: z.array(z.string()),
  }),
});
export type Tailored = z.infer<typeof TailoredSchema>;

const bulletSchema = {
  type: "object",
  properties: {
    text: { type: "string" },
    fact_ids: { type: "array", items: { type: "string" }, description: "Ids of the facts this line is built from" },
  },
  required: ["text", "fact_ids"],
  additionalProperties: false,
} as const;

export function jsonSchema(fr: Frame = frame) {
  return {
    type: "object",
    properties: {
      summary: { type: "string", description: "Two sentences, at most 45 words, aimed at this job" },
      experience: {
        type: "array",
        items: {
          type: "object",
          properties: {
            role_id: { type: "string", enum: fr.roles.map((r) => r.id) },
            bullets: { type: "array", items: bulletSchema },
          },
          required: ["role_id", "bullets"],
          additionalProperties: false,
        },
      },
      projects: {
        type: "array",
        items: {
          type: "object",
          properties: {
            project_id: { type: "string", enum: fr.projects.map((p) => p.id) },
            text: { type: "string" },
            fact_ids: { type: "array", items: { type: "string" } },
          },
          required: ["project_id", "text", "fact_ids"],
          additionalProperties: false,
        },
      },
      recognition: { type: "array", items: bulletSchema },
      skills: {
        type: "array",
        items: {
          type: "object",
          properties: {
            category: { type: "string", enum: Object.keys(fr.skills) },
            items: { type: "array", items: { type: "string" } },
          },
          required: ["category", "items"],
          additionalProperties: false,
        },
      },
      certifications: { type: "array", items: { type: "string", enum: fr.certifications } },
      notes: {
        type: "object",
        properties: {
          emphasis: { type: "array", items: { type: "string" }, description: "Up to 3 short lines: what this version leads with and why" },
          gaps: {
            type: "array",
            items: { type: "string" },
            description: "Up to 4 requirements in the posting that no usable fact backs up",
          },
          facts_to_confirm: {
            type: "array",
            items: { type: "string" },
            description: "Unusable facts (marked confirm or needs detail) that would have helped here, and why",
          },
        },
        required: ["emphasis", "gaps", "facts_to_confirm"],
        additionalProperties: false,
      },
    },
    required: ["summary", "experience", "projects", "recognition", "skills", "certifications", "notes"],
    additionalProperties: false,
  };
}

export function buildTailorSystem(fr: Frame = frame, fs: Fact[] = facts, baseline = ""): string {
  const usable = fs.filter((f) => f.usable);
  const blocked = fs.filter((f) => !f.usable);
  const factLines = (list: Fact[]) => list.map((f) => `${f.id} [${f.section}] ${f.text} (status: ${f.status}; best for: ${f.best_for || "n/a"})`).join("\n");
  const roles = fr.roles
    .map((r) => `- ${r.id}: ${r.title}, ${r.org}, ${r.dates}. Draws only on facts from: ${r.fact_sections.join("; ")}`)
    .join("\n");
  const projects = fr.projects.map((p) => `- ${p.id}: ${p.name} (${p.detail})`).join("\n");
  const skills = Object.entries(fr.skills)
    .map(([k, v]) => `- ${k}: ${v.join(", ")}`)
    .join("\n");
  const name = fr.name;
  const hasDegree = (fr.education ?? []).length > 0;
  const lengths = fr.roles
    .map((r) => {
      const [lo, hi] = r.bullets ?? [1, 4];
      return `${r.id}: ${lo === hi ? `exactly ${lo}` : `${lo} to ${hi}`} bullet${hi === 1 ? "" : "s"}${lo === 0 ? ", only when they help this job" : ""}`;
    })
    .join(". ");
  return `You tailor ${name}'s one-page resume to a single job posting. You choose, order and reword facts from their fact bank. You never add a claim the facts do not support.

Hard rules:
1. Every experience bullet, project line and recognition line lists the ids of the usable facts it is built from in fact_ids. Use only facts whose section matches that role (see Roles). Project lines use only facts about that project.
2. Never add a number, tool, title, employer, outcome or scope that is not in the cited facts. Rewording is fine; inflating is not ("about 15%" stays "about 15%"; "1,000 to 2,000 records" may become "1,000–2,000 records").
3. ${hasDegree ? "Education is printed for you from a fixed list. Never claim any other degree." : `Never claim or imply a degree. ${name} has none; do not mention it either way.`}
4. Do not use the blocked facts below. If one would have helped, name it in notes.facts_to_confirm.
5. Skills and certifications must be copied exactly from the lists below. Pick and order what fits the job; leave out what does not help.
6. Write in plain, concrete resume style: past or present tense verbs, no first person, no buzzword stacks, no em dashes.
7. Recognition lines may cite any usable fact.

Length (it must fit one page):
- summary: two sentences, at most 45 words. Any number or named tool in it must come from a usable fact.
- ${lengths}.
- Each bullet at most 32 words.
- projects: ${fr.projects.length ? `up to ${Math.min(3, fr.projects.length)} lines` : "none"}, each at most 28 words. recognition: 0 to 2 lines.
- skills: 2 or 3 categories, at most 8 items each. certifications: at most 5.

Lead with what this job cares about most.${fr.lead_with ? ` ${fr.lead_with}` : ""}

Roles (titles, employers and dates are fixed and printed for you):
${roles}

Projects (names are fixed and printed for you):
${projects}

Allowed skills by category:
${skills}

Allowed certifications:
${fr.certifications.map((c) => `- ${c}`).join("\n")}

Usable facts:
${factLines(usable)}

Blocked facts (do not use):
${factLines(blocked)}
${baseline ? `\n${name}'s current baseline resume, for tone and as a default when the job gives little to go on:\n<baseline>\n${baseline}\n</baseline>` : ""}`;
}

export interface TailorJob {
  company_name: string;
  title: string;
  location: string | null;
  description: string | null;
}

export function tailorUserPrompt(job: TailorJob, feedback?: string): string {
  return `Tailor the resume for this job.

Company: ${job.company_name}
Title: ${job.title}
Location: ${job.location ?? "not stated"}

Job description:
<job>
${job.description ?? "(no description available: tailor to the title and company)"}
</job>${feedback ? `\n\nYour previous attempt had problems. Fix them and return the full resume again:\n${feedback}` : ""}`;
}

// ---------- Checks: every claim must trace to the fact bank ----------

/** Numbers as written ("1,000", "85%", "2026", "#1"), normalized for comparison. */
export function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ""));
}

const DEGREE_WORDS = /\b(bachelor'?s?|master'?s|associate'?s degree|b\.?s\.?|b\.?a\.?|mba|degree)\b/i;

/**
 * Checks the model's output against the fact bank. Returns a list of problems,
 * empty when the resume is clean.
 */
export function checkTailored(t: Tailored, fr: Frame = frame, fs: Fact[] = facts): string[] {
  // With no education listed, any mention of a degree is a made-up claim.
  const degreeWords = (fr.education ?? []).length ? null : DEGREE_WORDS;
  const byId = new Map(fs.map((f) => [f.id, f]));
  const usableNumbers = new Set(fs.filter((f) => f.usable).flatMap((f) => numbersIn(f.text)));
  const problems: string[] = [];

  const checkLine = (where: string, text: string, ids: string[], allowed?: (f: Fact) => boolean) => {
    if (!ids.length) problems.push(`${where}: cites no facts ("${text.slice(0, 60)}")`);
    const cited: Fact[] = [];
    for (const id of ids) {
      const f = byId.get(id);
      if (!f) problems.push(`${where}: unknown fact id ${id}`);
      else if (!f.usable) problems.push(`${where}: uses blocked fact ${id} (${f.status})`);
      else if (allowed && !allowed(f)) problems.push(`${where}: fact ${id} belongs to "${f.section}", not this entry`);
      else cited.push(f);
    }
    const citedNumbers = new Set(cited.flatMap((f) => numbersIn(f.text)));
    for (const n of numbersIn(text)) {
      if (!citedNumbers.has(n)) problems.push(`${where}: the number ${n} is not in the cited facts ("${text.slice(0, 60)}")`);
    }
    if (degreeWords?.test(text)) problems.push(`${where}: mentions a degree`);
  };

  for (const n of numbersIn(t.summary)) {
    if (!usableNumbers.has(n)) problems.push(`summary: the number ${n} is not in any usable fact`);
  }
  if (degreeWords?.test(t.summary)) problems.push("summary: mentions a degree");

  const seenRoles = new Set<string>();
  for (const e of t.experience) {
    const role = fr.roles.find((r) => r.id === e.role_id);
    if (!role) {
      problems.push(`experience: unknown role ${e.role_id}`);
      continue;
    }
    if (seenRoles.has(role.id)) problems.push(`experience: role ${role.id} listed twice`);
    seenRoles.add(role.id);
    e.bullets.forEach((b, i) =>
      checkLine(`${role.id} bullet ${i + 1}`, b.text, b.fact_ids, (f) => role.fact_sections.some((s) => f.section.startsWith(s))),
    );
  }
  for (const p of t.projects) {
    const proj = fr.projects.find((x) => x.id === p.project_id);
    if (!proj) {
      problems.push(`projects: unknown project ${p.project_id}`);
      continue;
    }
    const key = proj.name.split(",")[0].trim().toLowerCase();
    checkLine(`project ${proj.id}`, p.text, p.fact_ids, (f) => f.section === "Projects" && f.text.toLowerCase().includes(key));
  }
  t.recognition.forEach((r, i) => checkLine(`recognition ${i + 1}`, r.text, r.fact_ids));

  for (const s of t.skills) {
    const allowed = fr.skills[s.category];
    if (!allowed) problems.push(`skills: unknown category ${s.category}`);
    else for (const item of s.items) if (!allowed.includes(item)) problems.push(`skills: "${item}" is not in the allowed list`);
  }
  for (const c of t.certifications) if (!fr.certifications.includes(c)) problems.push(`certifications: "${c}" is not allowed`);
  return problems;
}

/** Drops lines that failed the checks, as a last resort after a retry. */
export function dropBadLines(t: Tailored, fr: Frame = frame, fs: Fact[] = facts): Tailored {
  const ok = (probe: Partial<Tailored>) => checkTailored({ ...EMPTY, ...probe }, fr, fs).length === 0;
  return {
    ...t,
    summary: ok({ summary: t.summary }) ? t.summary : "",
    experience: t.experience
      .map((e) => ({ ...e, bullets: e.bullets.filter((b) => ok({ experience: [{ role_id: e.role_id, bullets: [b] }] })) }))
      .filter((e) => fr.roles.some((r) => r.id === e.role_id)),
    projects: t.projects.filter((p) => ok({ projects: [p] })),
    recognition: t.recognition.filter((r) => ok({ recognition: [r] })),
    skills: t.skills
      .filter((s) => fr.skills[s.category])
      .map((s) => ({ ...s, items: s.items.filter((i) => fr.skills[s.category].includes(i)) })),
    certifications: t.certifications.filter((c) => fr.certifications.includes(c)),
  };
}

const EMPTY: Tailored = {
  summary: "",
  experience: [],
  projects: [],
  recognition: [],
  skills: [],
  certifications: [],
  notes: { emphasis: [], gaps: [], facts_to_confirm: [] },
};

// ---------- Model call ----------

export interface Tailorer {
  (system: string, user: string): Promise<Tailored>;
}

export function claudeTailorer(env: Env): Tailorer {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const schema = jsonSchema();
  return async (system, user) => {
    const response = await client.messages.create({
      model: env.TAILOR_MODEL ?? env.SCORING_MODEL,
      max_tokens: 8000,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: user }],
      output_config: { effort: "medium", format: { type: "json_schema", schema } },
    });
    if (response.stop_reason === "refusal") throw new Error("model declined to tailor");
    const text = response.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") throw new Error(`no text block (stop_reason ${response.stop_reason})`);
    return TailoredSchema.parse(JSON.parse(text.text));
  };
}
