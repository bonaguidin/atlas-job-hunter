// How the poller picks boards, backs off failing ones, and reads locations.
import { describe, expect, it } from "vitest";
import { activeCompanies } from "../src/config";
import { targeting } from "./targeting";
import { backoffMinutes, pickBatch } from "../src/poll";
import { checkRules } from "../src/rules";
import type { Company, FetchedJob } from "../src/types";

describe("picking boards to poll", () => {
  it("polls a board that asks for few requests no more often than its interval", () => {
    const slow: Company = { name: "Slow", ats: "greenhouse", slug: "slow", min_interval_minutes: 360 };
    const states = new Map([["greenhouse:slow", { company_key: "greenhouse:slow", seeded_at: "x", last_polled_at: "2026-11-30T12:00:00Z" }]]);
    expect(pickBatch([slow], states, 1, new Date("2026-11-30T15:00:00Z"))).toEqual([]);
    expect(pickBatch([slow], states, 1, new Date("2026-11-30T18:00:00Z"))).toEqual([slow]);
  });
});

describe("backing off failing boards", () => {
  it("doubles the wait with each failure in a row, up to 6 hours", () => {
    expect(backoffMinutes(0)).toBe(0);
    expect(backoffMinutes(1)).toBe(15);
    expect(backoffMinutes(2)).toBe(30);
    expect(backoffMinutes(3)).toBe(60);
    expect(backoffMinutes(40)).toBe(360);
  });

  it("skips a failing board until its backoff has passed", () => {
    const gh: Company = { name: "Acme", ats: "greenhouse", slug: "acme" };
    const states = new Map([
      ["greenhouse:acme", { company_key: "greenhouse:acme", seeded_at: "x", last_polled_at: "2026-11-30T12:00:00Z", fail_count: 3 }],
    ]);
    expect(pickBatch([gh], states, 1, new Date("2026-11-30T12:30:00Z"))).toEqual([]);
    expect(pickBatch([gh], states, 1, new Date("2026-11-30T13:00:00Z"))).toEqual([gh]);
  });
});

describe("paused sources", () => {
  it("are left out of polling", () => {
    const a: Company = { name: "A", ats: "greenhouse", slug: "a" };
    const b: Company = { name: "B", ats: "lever", slug: "b", paused: "board moved" };
    expect(activeCompanies([a, b])).toEqual([a]);
  });
});

describe("US remote locations", () => {
  const job = (title: string, location: string, remote = false): FetchedJob => ({ atsId: "1", title, location, remote, url: "u" });
  const employer: Company = { name: "Acme", ats: "greenhouse", slug: "acme" };

  it("treats a country-only US location as US remote", () => {
    for (const loc of ["United States", "USA", "United States - Remote", "US"]) {
      expect(checkRules(job("Operations Analyst - AMER", loc), employer, targeting).status, loc).toBe("pass");
    }
    expect(checkRules(job("Operations Analyst", "Seattle, WA, United States"), employer, targeting).status).toBe("fail");
  });

  it("rejects remote jobs when remote_us is off", () => {
    const t = { ...targeting, location: { ...targeting.location, remote_us: false } };
    expect(checkRules(job("Operations Analyst", "Remote - US", true), employer, t).status).toBe("fail");
    expect(checkRules(job("Operations Analyst", "Denver, CO"), employer, t).status).toBe("pass");
  });
});
