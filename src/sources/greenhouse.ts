import type { FetchedJob } from "../types";
import { htmlToText, parsePay } from "../text";

const BASE = "https://boards-api.greenhouse.io/v1/boards";

interface GhListJob {
  id: number;
  title: string;
  updated_at?: string;
  absolute_url: string;
  location?: { name?: string };
}

/** List endpoint only: no descriptions, so polling stays light. */
export function parseGreenhouseList(body: { jobs?: GhListJob[] }): FetchedJob[] {
  return (body.jobs ?? []).map((j) => {
    const location = j.location?.name ?? "";
    return {
      atsId: String(j.id),
      title: j.title,
      location,
      remote: /remote/i.test(location),
      url: j.absolute_url,
      postedAt: j.updated_at,
    };
  });
}

export async function fetchGreenhouse(slug: string, f: typeof fetch = fetch): Promise<FetchedJob[]> {
  const res = await f(`${BASE}/${encodeURIComponent(slug)}/jobs`);
  if (!res.ok) throw new Error(`greenhouse ${slug}: HTTP ${res.status}`);
  return parseGreenhouseList(await res.json());
}

/** Single job, fetched only for jobs that passed the title rules. */
export async function fetchGreenhouseDetail(
  slug: string,
  atsId: string,
  f: typeof fetch = fetch,
): Promise<{ description: string; payMin?: number; payMax?: number }> {
  const res = await f(`${BASE}/${encodeURIComponent(slug)}/jobs/${encodeURIComponent(atsId)}?pay_transparency=true`);
  if (!res.ok) throw new Error(`greenhouse ${slug}/${atsId}: HTTP ${res.status}`);
  const body = (await res.json()) as {
    content?: string;
    pay_input_ranges?: { min_cents?: number; max_cents?: number; currency_type?: string }[];
  };
  const description = htmlToText(body.content ?? "");
  const range = body.pay_input_ranges?.find((r) => (r.currency_type ?? "USD") === "USD");
  if (range?.min_cents && range?.max_cents) {
    return { description, payMin: Math.round(range.min_cents / 100), payMax: Math.round(range.max_cents / 100) };
  }
  const pay = parsePay(description);
  return { description, payMin: pay?.min, payMax: pay?.max };
}
