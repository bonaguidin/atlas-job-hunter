import type { FetchedJob } from "../types";
import { parsePay } from "../text";

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  createdAt?: number;
  workplaceType?: string;
  categories?: { location?: string; allLocations?: string[] };
  descriptionPlain?: string;
  additionalPlain?: string;
  lists?: { text?: string; content?: string }[];
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
}

function annualize(n: number, interval?: string): number {
  if (!interval) return n;
  if (/hour/i.test(interval)) return n * 2080;
  if (/month/i.test(interval)) return n * 12;
  return n;
}

export function parseLever(body: LeverPosting[]): FetchedJob[] {
  return body.map((p) => {
    const location = p.categories?.location ?? p.categories?.allLocations?.join(" / ") ?? "";
    const listText = (p.lists ?? []).map((l) => `${l.text ?? ""}\n${(l.content ?? "").replace(/<[^>]+>/g, " ")}`).join("\n");
    const description = [p.descriptionPlain, listText, p.additionalPlain].filter(Boolean).join("\n\n").trim();
    let payMin: number | undefined;
    let payMax: number | undefined;
    const sr = p.salaryRange;
    if (sr?.min && sr?.max && (sr.currency ?? "USD") === "USD") {
      payMin = Math.round(annualize(sr.min, sr.interval));
      payMax = Math.round(annualize(sr.max, sr.interval));
    } else {
      const pay = parsePay(description);
      payMin = pay?.min;
      payMax = pay?.max;
    }
    return {
      atsId: p.id,
      title: p.text,
      location,
      remote: p.workplaceType === "remote" || /remote/i.test(location),
      url: p.hostedUrl,
      description,
      payMin,
      payMax,
      postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : undefined,
    };
  });
}

export async function fetchLever(slug: string, f: typeof fetch = fetch): Promise<FetchedJob[]> {
  const res = await f(`https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`);
  if (!res.ok) throw new Error(`lever ${slug}: HTTP ${res.status}`);
  return parseLever(await res.json());
}
