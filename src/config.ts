import targetingJson from "./generated/targeting.json";
import resumeJson from "./generated/resume.json";
import companiesJson from "../config/companies.json";
import type { Company } from "./types";

/** profile/targeting.yaml, compiled to JSON by scripts/build-config.mjs. */
export interface Targeting {
  candidate: {
    /** First name, used in prompts and messages. */
    name: string;
    /** Short facts the scorer should weigh: work authorization, degree, strongest evidence, level. */
    facts: string[];
  };
  tiers: { id: number; name: string; alert: "live" | "daily_digest"; example_titles: string[] }[];
  pay: { floor_usd_year: number; target_usd_year: [number, number] };
  location: {
    /** Accept fully remote jobs in the US. */
    remote_us: boolean;
    /** Name of your area, shown in messages, e.g. "Denver area". Leave empty for remote only. */
    home_label?: string;
    /** Place names that count as your area for onsite and hybrid jobs. */
    home_area: string[];
  };
  exclude_industries: string[];
  alerts: {
    min_score: number;
    window_local: [string, string];
    timezone: string;
    max_per_hour: number;
    /** Jobs that need a move alert only at this score or higher. */
    relocation_min?: number;
  };
  /**
   * require_include true: a title needs an include keyword. false: any title
   * not excluded goes to the scorer, and include keywords only label the reason.
   */
  title_rules: { require_include?: boolean; include: string[]; exclude: string[]; allow?: string[] };
}

export const targeting = targetingJson as unknown as Targeting;
export const resumeMarkdown: string = (resumeJson as { markdown: string }).markdown;
/** Every configured source, including paused ones. */
export const allCompanies: Company[] = (companiesJson as { companies: Company[] }).companies;
/** The sources we actually poll: paused ones (see Company.paused) are left out. */
export const companies: Company[] = activeCompanies(allCompanies);

export function activeCompanies(all: Company[]): Company[] {
  return all.filter((c) => !c.paused);
}
