/**
 * SmartRecruiters public postings API (no key): used by large employers such
 * as ServiceNow and Equinox. The list has no descriptions; scoring fetches a
 * job's description on demand, as for Greenhouse.
 * https://developers.smartrecruiters.com/docs/posting-api
 */
import { htmlToText } from "../text";
import type { FetchedJob } from "../types";

const BASE = "https://api.smartrecruiters.com/v1/companies";
const PAGE = 100;
/** Up to 1,000 postings per company, which covers every employer we follow. */
const MAX_PAGES = 10;

interface SrPosting {
  id: string;
  name?: string;
  releasedDate?: string;
  location?: { city?: string; region?: string; country?: string; remote?: boolean; fullLocation?: string };
}

export function srLocation(p: SrPosting): string {
  const l = p.location ?? {};
  const place = l.fullLocation || [l.city, l.region, (l.country ?? "").toUpperCase()].filter(Boolean).join(", ");
  return l.remote ? `Remote - ${place || "US"}` : place;
}

export function parseSmartRecruiters(companyId: string, body: { content?: SrPosting[] }): FetchedJob[] {
  return (body.content ?? [])
    .filter((p) => p.id && p.name && (p.location?.country ?? "us").toLowerCase() === "us")
    .map((p) => ({
      atsId: p.id,
      title: p.name!.trim(),
      location: srLocation(p),
      remote: p.location?.remote === true,
      url: `https://jobs.smartrecruiters.com/${encodeURIComponent(companyId)}/${encodeURIComponent(p.id)}`,
      postedAt: p.releasedDate,
    }));
}

export async function fetchSmartRecruiters(companyId: string, f: typeof fetch = fetch): Promise<FetchedJob[]> {
  const out: FetchedJob[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await f(`${BASE}/${encodeURIComponent(companyId)}/postings?limit=${PAGE}&offset=${page * PAGE}`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`smartrecruiters ${companyId}: HTTP ${res.status}`);
    const body = (await res.json()) as { content?: SrPosting[]; totalFound?: number };
    out.push(...parseSmartRecruiters(companyId, body));
    if ((body.content?.length ?? 0) < PAGE || (page + 1) * PAGE >= (body.totalFound ?? 0)) break;
  }
  return out;
}

/** The posting's full text, for scoring. */
export async function fetchSmartRecruitersDetail(companyId: string, postingId: string, f: typeof fetch = fetch): Promise<string> {
  const res = await f(`${BASE}/${encodeURIComponent(companyId)}/postings/${encodeURIComponent(postingId)}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`smartrecruiters ${companyId}/${postingId}: HTTP ${res.status}`);
  const body = (await res.json()) as { jobAd?: { sections?: Record<string, { text?: string }> } };
  const s = body.jobAd?.sections ?? {};
  return ["jobDescription", "qualifications", "additionalInformation"]
    .map((k) => htmlToText(s[k]?.text ?? ""))
    .filter(Boolean)
    .join("\n\n");
}
