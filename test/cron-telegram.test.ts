// Regressions from Dec 1, 2026: queued alerts never sent from the cron.
import { describe, expect, it } from "vitest";
import { companies, targeting } from "../src/config";
import { applyCompanyJobs, pollBatch } from "../src/poll";
import { Telegram } from "../src/telegram";
import type { Company } from "../src/types";
import { makeD1 } from "./d1";

/** Behaves like fetch on Workers: throws when called with any `this` but the global one. */
function workersLikeFetch(calls: string[]) {
  return function (this: unknown, input: string | URL | Request) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    calls.push(String(input));
    return Promise.resolve(Response.json({ ok: true, result: { message_id: 1 } }));
  } as typeof fetch;
}

describe("Telegram client on Workers", () => {
  it("sends with an unbound fetch passed in, as runOnce does", async () => {
    const calls: string[] = [];
    const tg = new Telegram("TOKEN", workersLikeFetch(calls));
    await expect(tg.sendMessage("42", "hi")).resolves.toEqual({ message_id: 1 });
    expect(calls[0]).toContain("/sendMessage");
  });
});

describe("poll guard", () => {
  const acme: Company = { name: "Acme", ats: "greenhouse", slug: "acme" };
  const now = new Date("2026-12-01T15:00:00Z");

  it("skips postings with no title or location instead of throwing", async () => {
    const db = makeD1();
    const jobs = [
      { atsId: "1", title: undefined, location: "Remote - US", remote: true, url: "https://x.test/1" },
      { atsId: "2", title: "Operations Manager", location: undefined, remote: false, url: "https://x.test/2" },
    ] as never;
    const r = await applyCompanyJobs(db, acme, jobs, targeting, now, false);
    expect(r.newJobs).toBe(1);
  });

  it("records a company that throws mid-apply and doesn't fail the run", async () => {
    const db = makeD1();
    const board = { jobs: [{ id: 9, title: "Ops Lead", location: { name: "Remote - US" }, absolute_url: "https://x.test/9" }] };
    const f = (async () => Response.json(board)) as typeof fetch;
    // A malformed config value makes the rules throw for this company.
    const bad: Company = { name: "Bad", ats: "greenhouse", slug: "bad", industry: 5 as never };
    await db
      .prepare("INSERT INTO company_state (company_key, seeded_at, last_polled_at, fail_count) VALUES ('greenhouse:bad', ?1, ?1, 0)")
      .bind("2026-11-30T00:00:00Z")
      .run();
    const s = await pollBatch(db, [bad], targeting, now, f);
    expect(s).toMatchObject({ polled: 1, failed: 1 });
    const row = await db.prepare("SELECT last_polled_at, fail_count, last_error FROM company_state").first<Record<string, unknown>>();
    expect(row).toMatchObject({ last_polled_at: now.toISOString(), fail_count: 1 });
    expect(String(row?.last_error)).toContain("apply:");
  });
});

void companies;
