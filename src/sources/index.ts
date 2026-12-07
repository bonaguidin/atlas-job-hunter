import type { Company, FetchedJob } from "../types";
import { fetchAshby } from "./ashby";
import { fetchGreenhouse } from "./greenhouse";
import { fetchLever } from "./lever";
import { fetchSmartRecruiters } from "./smartrecruiters";

export function fetchCompany(c: Company, f: typeof fetch = fetch): Promise<FetchedJob[]> {
  switch (c.ats) {
    case "greenhouse":
      return fetchGreenhouse(c.slug, f);
    case "lever":
      return fetchLever(c.slug, f);
    case "ashby":
      return fetchAshby(c.slug, f);
    case "smartrecruiters":
      return fetchSmartRecruiters(c.slug, f);
  }
}
