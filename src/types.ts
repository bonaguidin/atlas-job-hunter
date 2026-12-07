/** Applicant tracking systems Atlas can read. Each has a free, public job board API. */
export type Ats = "greenhouse" | "lever" | "ashby" | "smartrecruiters";

export interface Company {
  name: string;
  ats: Ats;
  /** Board name, e.g. "acme" from boards.greenhouse.io/acme or jobs.lever.co/acme. */
  slug: string;
  /** Free-text industry, used to drop excluded industries before scoring. */
  industry?: string;
  /** A company you'd move for: its jobs outside your area still get scored (see alerts.relocation_min). */
  dream?: boolean;
  /** Poll no more often than this. For boards that ask for few requests a day. */
  min_interval_minutes?: number;
  /** Why this source is switched off, e.g. a board that moved. Paused sources are not polled. */
  paused?: string;
}

/** One posting as a source returns it, normalized across ATSs. */
export interface FetchedJob {
  atsId: string;
  title: string;
  location: string;
  remote: boolean;
  url: string;
  description?: string;
  payMin?: number;
  payMax?: number;
  postedAt?: string;
  /** Employer, when the source lists many employers. */
  companyName?: string;
}

export interface Env {
  DB: D1Database;
  TIMEZONE: string;
  SCORING_MODEL: string;
  SCORE_BATCH: string;
  SCORE_DAILY_CAP?: string;
  /** Model for resume tailoring; falls back to SCORING_MODEL. */
  TAILOR_MODEL?: string;
  ANTHROPIC_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_CHAT_ID?: string;
}

export const companyKey = (c: Pick<Company, "ats" | "slug">) => `${c.ats}:${c.slug}`;
