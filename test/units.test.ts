import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { targeting } from "./targeting";
import { alertButtons, formatAlert } from "../src/alerts";
import { checkRules, isHomeArea } from "../src/rules";
import { payAdjustment, routeJob } from "../src/score";
import { parseAshby } from "../src/sources/ashby";
import { parseGreenhouseList } from "../src/sources/greenhouse";
import { parseLever } from "../src/sources/lever";
import { htmlToText, parsePay } from "../src/text";
import { inWindow } from "../src/time";
import type { Company, FetchedJob } from "../src/types";

const fixture = (name: string) => JSON.parse(readFileSync(`test/fixtures/${name}`, "utf8"));
const acme: Company = { name: "Acme", ats: "greenhouse", slug: "acme", industry: "software" };
const job = (over: Partial<FetchedJob>): FetchedJob => ({
  atsId: "1",
  title: "Operations Analyst",
  location: "Remote - US",
  remote: true,
  url: "https://example.com/1",
  ...over,
});

describe("parsePay", () => {
  it("reads annual ranges with commas or k", () => {
    expect(parsePay("Base pay: $72,000 - $85,000 per year")).toEqual({ min: 72000, max: 85000 });
    expect(parsePay("$80K – $95K")).toEqual({ min: 80000, max: 95000 });
    expect(parsePay("$65k to $78k")).toEqual({ min: 65000, max: 78000 });
  });
  it("annualizes hourly ranges", () => {
    expect(parsePay("$25 - $30 per hour")).toEqual({ min: 52000, max: 62400 });
  });
  it("returns undefined when there is no range", () => {
    expect(parsePay("Competitive salary")).toBeUndefined();
    expect(parsePay("We raised $50M")).toBeUndefined();
  });
});

describe("htmlToText", () => {
  it("decodes Greenhouse's escaped HTML", () => {
    const text = htmlToText(fixture("greenhouse_detail.json").content);
    expect(text).toContain("Help teams adopt AI tools.");
    expect(text).toContain("- Build Power Automate flows");
    expect(text).not.toContain("<");
  });
});

describe("source parsers", () => {
  it("greenhouse list", () => {
    const jobs = parseGreenhouseList(fixture("greenhouse.json"));
    expect(jobs).toHaveLength(3);
    expect(jobs[0]).toMatchObject({ atsId: "1001", remote: true, location: "Remote - US" });
  });
  it("lever, with salary range and remote flag", () => {
    const jobs = parseLever(fixture("lever.json"));
    expect(jobs[0]).toMatchObject({ atsId: "a1b2", payMin: 65000, payMax: 78000, remote: false, location: "Boulder, CO" });
    expect(jobs[0].description).toContain("Build n8n flows");
    expect(jobs[1].remote).toBe(true);
  });
  it("ashby, skipping unlisted jobs and reading compensation", () => {
    const jobs = parseAshby(fixture("ashby.json"));
    expect(jobs.map((j) => j.atsId)).toEqual(["x-1", "x-2"]);
    expect(jobs[0]).toMatchObject({ payMin: 80000, payMax: 95000, remote: true });
    expect(jobs[1]).toMatchObject({ payMin: 52000, payMax: 62400 });
  });
});

describe("checkRules", () => {
  it("passes a US-remote operations role", () => {
    expect(checkRules(job({}), acme, targeting).status).toBe("pass");
  });
  it("passes onsite roles in the home area", () => {
    const r = checkRules(job({ location: "Boulder, CO", remote: false }), acme, targeting);
    expect(r).toMatchObject({ status: "pass", reason: 'title "operations", Denver area' });
  });
  it("rejects excluded titles even when they include a target word", () => {
    const r = checkRules(job({ title: "Software Engineer, Operations Tools" }), acme, targeting);
    expect(r).toMatchObject({ status: "fail" });
    expect(r.reason).toContain("software engineer");
  });
  it("does not match keywords inside other words", () => {
    // "ops" must not match inside "workshops"; the label shows no include word matched.
    expect(checkRules(job({ title: "Workshops Lead" }), acme, targeting).reason).toContain('"open"');
  });
  it("sends any non-excluded title to the scorer, and still blocks excluded families", () => {
    expect(checkRules(job({ title: "Strategy Associate" }), acme, targeting).status).toBe("pass");
    expect(checkRules(job({ title: "Director of Operations" }), acme, targeting).status).toBe("fail");
    expect(checkRules(job({ title: "Account Executive, Mid-Market" }), acme, targeting).status).toBe("fail");
  });
  it("can require an include keyword", () => {
    const strict = { ...targeting, title_rules: { ...targeting.title_rules, require_include: true } };
    expect(checkRules(job({ title: "Strategy Associate" }), acme, strict).status).toBe("fail");
  });
  it("lets allow-listed titles skip a colliding exclude", () => {
    expect(checkRules(job({ title: "Power Platform Engineer" }), acme, targeting).status).toBe("pass");
    expect(checkRules(job({ title: "Platform Engineer" }), acme, targeting).status).toBe("fail");
  });
  it("rejects non-US remote and other cities", () => {
    expect(checkRules(job({ location: "Remote - London, UK" }), acme, targeting).status).toBe("fail");
    expect(checkRules(job({ location: "Remote - Hyderabad" }), acme, targeting).status).toBe("fail");
    expect(checkRules(job({ location: "Seattle, WA", remote: false }), acme, targeting).status).toBe("fail");
  });
  it("lets dream companies through other cities, flagged for relocation", () => {
    const r = checkRules(job({ location: "San Francisco, CA", remote: false }), { ...acme, dream: true }, targeting);
    expect(r).toEqual(expect.objectContaining({ status: "pass", needsRelocation: true }));
  });
  it("rejects listed pay under the floor and excluded industries", () => {
    expect(checkRules(job({ payMin: 40000, payMax: 50000 }), acme, targeting).status).toBe("fail");
    expect(checkRules(job({}), { ...acme, industry: "Healthcare services" }, targeting).status).toBe("fail");
  });
});

describe("home area", () => {
  it("matches whole place names only", () => {
    expect(isHomeArea("Aurora, CO", targeting)).toBe(true);
    expect(isHomeArea("Aurora, IL", targeting)).toBe(false);
    expect(isHomeArea("Denver, Colorado", targeting)).toBe(true);
  });
});

describe("pay adjustment and routing", () => {
  it("penalizes pay below target and adds nothing above it", () => {
    expect(payAdjustment(targeting, null, null)).toBe(0);
    expect(payAdjustment(targeting, 65000, 80000)).toBe(0);
    expect(payAdjustment(targeting, 85000, 95000)).toBe(0);
    expect(payAdjustment(targeting, 95000, 120000)).toBe(0);
    expect(payAdjustment(targeting, 55000, 62000)).toBe(-10);
  });
  it("routes by score, tier and relocation", () => {
    expect(routeJob(targeting, 80, 1, false)).toBe("queued");
    expect(routeJob(targeting, 69, 1, false)).toBe("none");
    expect(routeJob(targeting, 70, 1, false)).toBe("queued");
    expect(routeJob(targeting, 80, 3, false)).toBe("digest");
    expect(routeJob(targeting, 84, 1, true)).toBe("none");
    expect(routeJob(targeting, 85, 1, true)).toBe("queued");
    // Over the bar but no target tier: digest, not a live ping.
    expect(routeJob(targeting, 90, 0, false)).toBe("digest");
    expect(routeJob(targeting, 50, 0, false)).toBe("none");
  });
});

describe("alert window across daylight saving", () => {
  const w: [string, string] = ["08:00", "18:00"];
  it("handles standard time (UTC-6)", () => {
    expect(inWindow(new Date("2026-12-01T13:59:00Z"), "America/Chicago", w)).toBe(false); // 7:59 AM
    expect(inWindow(new Date("2026-12-01T14:00:00Z"), "America/Chicago", w)).toBe(true); // 8:00 AM
    expect(inWindow(new Date("2026-12-01T23:59:00Z"), "America/Chicago", w)).toBe(true); // 5:59 PM
    expect(inWindow(new Date("2026-12-02T00:00:00Z"), "America/Chicago", w)).toBe(false); // 6:00 PM
  });
  it("handles daylight time (UTC-5)", () => {
    expect(inWindow(new Date("2026-07-01T13:00:00Z"), "America/Chicago", w)).toBe(true); // 8:00 AM CDT
  });
});

describe("degree flag", () => {
  it("suggests reaching the hiring manager when a degree is required", () => {
    const row = { id: 1, title: "Operations Lead", company_name: "Acme", location: "Denver, CO", remote: 0, url: "u",
      pay_min: null, pay_max: null, score: 78, tier: 1, score_reason: null, first_seen_at: "2026-12-01T15:00:00Z",
      repost_of: null, needs_relocation: 0 };
    expect(formatAlert({ ...row, degree_required: 1 }, new Date("2026-12-01T15:05:00Z"))).toContain("hiring manager");
    expect(formatAlert({ ...row, degree_required: 0 }, new Date("2026-12-01T15:05:00Z"))).not.toContain("hiring manager");
  });
});

describe("alert buttons", () => {
  it("offers one posting link, then Applying, Skip and Not for me", () => {
    const kb = alertButtons({ id: 7, url: "https://x.test/job" }).inline_keyboard;
    expect(kb[0]).toEqual([{ text: "Open posting", url: "https://x.test/job" }]);
    expect(kb[1].map((b) => ("callback_data" in b ? b.callback_data : null))).toEqual(["apply:7", "skip:7", "not_for_me:7"]);
  });
});
