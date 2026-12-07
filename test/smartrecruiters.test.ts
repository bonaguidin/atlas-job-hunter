import { describe, expect, it } from "vitest";
import { fetchSmartRecruiters, fetchSmartRecruitersDetail, parseSmartRecruiters } from "../src/sources/smartrecruiters";

const page = (n: number, total: number, offset = 0) => ({
  totalFound: total,
  content: Array.from({ length: n }, (_, i) => ({
    id: String(offset + i),
    name: `Workflow Automation Lead ${offset + i}`,
    releasedDate: "2026-12-02T10:00:00.000Z",
    location: { city: "Denver", region: "CO", country: "us", remote: false },
  })),
});

describe("smartrecruiters", () => {
  it("keeps US postings and builds the public job link", () => {
    const jobs = parseSmartRecruiters("ServiceNow", {
      content: [
        { id: "1", name: "Workflow Automation Lead", location: { city: "Denver", region: "CO", country: "us" } },
        { id: "2", name: "Solutions Consultant", location: { city: "Austin", region: "TX", country: "us", remote: true } },
        { id: "3", name: "Account Manager", location: { city: "London", country: "gb" } },
      ],
    });
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ atsId: "1", location: "Denver, CO, US", remote: false, url: "https://jobs.smartrecruiters.com/ServiceNow/1" });
    expect(jobs[1]).toMatchObject({ remote: true, location: "Remote - Austin, TX, US" });
  });

  it("reads every page up to the total", async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(url);
      const offset = Number(new URL(url).searchParams.get("offset"));
      return Response.json(page(offset < 200 ? 100 : 30, 230, offset));
    }) as unknown as typeof fetch;
    const jobs = await fetchSmartRecruiters("Equinox", f);
    expect(jobs).toHaveLength(230);
    expect(urls).toHaveLength(3);
  });

  it("joins the description sections as plain text", async () => {
    const f = (async () =>
      Response.json({
        jobAd: { sections: { jobDescription: { text: "<p>Own <b>automation</b></p>" }, qualifications: { text: "<ul><li>Power Platform</li></ul>" } } },
      })) as unknown as typeof fetch;
    const text = await fetchSmartRecruitersDetail("ServiceNow", "1", f);
    expect(text).toContain("Own automation");
    expect(text).toContain("Power Platform");
    expect(text).not.toMatch(/<p>|<b>/);
  });
});
