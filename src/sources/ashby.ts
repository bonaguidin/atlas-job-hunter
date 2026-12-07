import type { FetchedJob } from "../types";
import { parsePay } from "../text";

interface AshbyComponent {
  compensationType?: string;
  interval?: string;
  currencyCode?: string;
  minValue?: number;
  maxValue?: number;
}

interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  isRemote?: boolean;
  workplaceType?: string;
  isListed?: boolean;
  jobUrl?: string;
  applyUrl?: string;
  publishedAt?: string;
  descriptionPlain?: string;
  compensation?: {
    compensationTierSummary?: string;
    summaryComponents?: AshbyComponent[];
  };
}

function payFromComponents(cs: AshbyComponent[] | undefined): { min: number; max: number } | undefined {
  const salary = cs?.find((c) => /salary/i.test(c.compensationType ?? "") && (c.currencyCode ?? "USD") === "USD");
  if (!salary?.minValue || !salary?.maxValue) return undefined;
  const mult = /hour/i.test(salary.interval ?? "") ? 2080 : /month/i.test(salary.interval ?? "") ? 12 : 1;
  return { min: Math.round(salary.minValue * mult), max: Math.round(salary.maxValue * mult) };
}

export function parseAshby(body: { jobs?: AshbyJob[] }): FetchedJob[] {
  return (body.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const location = j.location ?? "";
      const description = j.descriptionPlain ?? "";
      const pay =
        payFromComponents(j.compensation?.summaryComponents) ??
        parsePay(j.compensation?.compensationTierSummary ?? "") ??
        parsePay(description);
      return {
        atsId: j.id,
        title: j.title,
        location,
        remote: j.isRemote === true || j.workplaceType === "Remote" || /remote/i.test(location),
        url: j.jobUrl ?? j.applyUrl ?? "",
        description,
        payMin: pay?.min,
        payMax: pay?.max,
        postedAt: j.publishedAt,
      };
    });
}

export async function fetchAshby(slug: string, f: typeof fetch = fetch): Promise<FetchedJob[]> {
  const res = await f(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`,
  );
  if (!res.ok) throw new Error(`ashby ${slug}: HTTP ${res.status}`);
  return parseAshby(await res.json());
}
