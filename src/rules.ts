import type { Targeting } from "./config";
import type { Company, FetchedJob } from "./types";

export interface RuleResult {
  status: "pass" | "fail";
  reason: string;
  needsRelocation: boolean;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Matches a keyword only as a whole word or phrase ("ai" not "maintain"). */
const wordRe = (kw: string) => new RegExp(`(^|[^a-z0-9])${escapeRegex(kw.toLowerCase())}([^a-z0-9]|$)`);

const NON_US =
  /\b(uk|united kingdom|london|canada|toronto|vancouver|germany|berlin|france|paris|india|bangalore|bengaluru|ireland|dublin|emea|apac|europe|australia|sydney|singapore|japan|tokyo|brazil|mexico|netherlands|amsterdam|spain|madrid|barcelona|poland|israel|hyderabad|pune|chennai|mumbai|delhi|gurgaon|noida|philippines|manila|colombia|bogota|argentina|buenos aires|chile|costa rica|portugal|lisbon|italy|milan|sweden|stockholm|denmark|copenhagen|norway|finland|switzerland|zurich|munich|belgium|austria|vienna|czech|prague|romania|ukraine|korea|seoul|china|beijing|shanghai|hong kong|taiwan|new zealand|south africa|nigeria|kenya|egypt|uae|dubai|saudi|turkey|istanbul|latam|montreal|ottawa|calgary)\b/i;
const US_MARK = /\b(us|u\.s\.|usa|united states|north america|americas)\b/i;

/** True when the location names a place in your home area (targeting.location.home_area). */
export function isHomeArea(location: string, t: Targeting): boolean {
  const l = location.toLowerCase();
  return t.location.home_area.some((p) => wordRe(p).test(l));
}

/** A location that names only the country, e.g. "United States" or "USA - Remote". */
const US_ONLY = /^\s*(remote\s*[-,:]?\s*)?(united states( of america)?|usa|u\.s\.a?\.?|us)(\s*[-,(]\s*(remote|anywhere)\)?)?\s*$/i;

export function isUsRemote(job: Pick<FetchedJob, "remote" | "location">): boolean {
  // Employers that list just the country, with no city, hire anywhere in the US.
  if (US_ONLY.test(job.location)) return true;
  if (!job.remote) return false;
  if (NON_US.test(job.location) && !US_MARK.test(job.location)) return false;
  return true;
}

/** Cheap checks that run before any Claude call. */
export function checkRules(job: FetchedJob, company: Company, t: Targeting): RuleResult {
  const fail = (reason: string): RuleResult => ({ status: "fail", reason, needsRelocation: false });

  const industry = (company.industry ?? "").toLowerCase();
  if (industry && t.exclude_industries.some((x) => industry.includes(x.toLowerCase()))) {
    return fail(`industry: ${company.industry}`);
  }

  const title = job.title.toLowerCase();
  const allowed = (t.title_rules.allow ?? []).some((kw) => wordRe(kw).test(title));
  const excluded = allowed ? undefined : t.title_rules.exclude.find((kw) => wordRe(kw).test(title));
  if (excluded) return fail(`title excludes "${excluded}"`);
  const included = t.title_rules.include.find((kw) => wordRe(kw).test(title));
  if (!included && t.title_rules.require_include !== false) {
    return fail("title matches no target keyword");
  }
  const label = included ?? "open";

  if (job.payMax !== undefined && job.payMax < t.pay.floor_usd_year) {
    return fail(`pay max $${job.payMax} under floor`);
  }

  if (t.location.remote_us && isUsRemote(job)) {
    return { status: "pass", reason: `title "${label}", US remote`, needsRelocation: false };
  }
  if (isHomeArea(job.location, t)) {
    return { status: "pass", reason: `title "${label}", ${t.location.home_label || "home area"}`, needsRelocation: false };
  }
  if (company.dream) {
    return { status: "pass", reason: `title "${label}", dream company, needs relocation`, needsRelocation: true };
  }
  return fail(`location "${job.location}" outside your area${t.location.remote_us ? " and not US remote" : ""}`);
}
