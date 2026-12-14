import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { dispatchAlerts, maybeSendDigest } from "../src/alerts";
import { runDemo } from "../src/demo";
import { targeting } from "./targeting";
import { pollBatch } from "../src/poll";
import { ClaudeBlocked } from "../src/claude-health";
import { scorePending, type ModelScore, type Scorer } from "../src/score";
import { Telegram } from "../src/telegram";
import type { Company } from "../src/types";
import { makeD1 } from "./d1";

const fixture = (name: string) => JSON.parse(readFileSync(`test/fixtures/${name}`, "utf8"));

const companies: Company[] = [
  { name: "Acme", ats: "greenhouse", slug: "acme", industry: "software" },
  { name: "Beta", ats: "lever", slug: "beta", industry: "software" },
  { name: "Gamma", ats: "ashby", slug: "gamma", industry: "ai" },
];

/** Fake network: ATS boards from fixtures, Telegram calls recorded. */
function makeFetch(boards: Record<string, unknown>) {
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  let nextId = 1;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://api.telegram.org/")) {
      const method = url.split("/").pop()!;
      sent.push({ method, body: JSON.parse(String(init?.body)) });
      return Response.json({ ok: true, result: { message_id: nextId++ } });
    }
    // Longest matching prefix wins, so a job-detail URL beats its board URL.
    const match = Object.keys(boards)
      .filter((prefix) => url.startsWith(prefix))
      .sort((a, b) => b.length - a.length)[0];
    if (match) return Response.json(boards[match]);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { f, sent };
}

const GH = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
const LEVER = "https://api.lever.co/v0/postings/beta";
const ASHBY = "https://api.ashbyhq.com/posting-api/job-board/gamma";

const fixedScorer =
  (score: Partial<ModelScore> = {}): Scorer =>
  async () => ({ fit_score: 82, tier: 1, excluded_industry: false, degree_required: false, reason: "Matches operations work", ...score });

// 8:00 AM Mountain on Dec 1, 2026.
const morning = new Date("2026-12-01T15:00:00Z");
const minutes = (d: Date, m: number) => new Date(d.getTime() + m * 60000);

describe("pipeline", () => {
  let db: D1Database;
  beforeEach(() => {
    db = makeD1();
  });

  async function pollAll(f: typeof fetch, at: Date) {
    // Five runs cover every company once (batch = ceil(3 / 5) = 1 per run).
    let total = { newJobs: 0, passedRules: 0, failed: 0 };
    for (let i = 0; i < 3; i++) {
      const s = await pollBatch(db, companies, targeting, minutes(at, i), f);
      total = { newJobs: total.newJobs + s.newJobs, passedRules: total.passedRules + s.passedRules, failed: total.failed + s.failed };
    }
    return total;
  }

  it("seeds existing jobs silently, then flags only new ones", async () => {
    const empty = { jobs: [] };
    const { f } = makeFetch({ [GH]: fixture("greenhouse.json"), [LEVER]: [], [ASHBY]: empty });
    const first = await pollAll(f, morning);
    expect(first.newJobs).toBe(0);
    const seeded = await db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE seeded = 1").first<{ n: number }>();
    expect(seeded?.n).toBe(3);

    const { f: f2 } = makeFetch({ [GH]: fixture("greenhouse.json"), [LEVER]: fixture("lever.json"), [ASHBY]: fixture("ashby.json") });
    const second = await pollAll(f2, minutes(morning, 5));
    expect(second.newJobs).toBe(4); // 2 Lever + 2 listed Ashby jobs
    const { results } = await db
      .prepare("SELECT title, rule_status FROM jobs WHERE seeded = 0 ORDER BY title")
      .all<{ title: string; rule_status: string }>();
    expect(results).toEqual([
      { title: "AI Operations Associate", rule_status: "pass" },
      { title: "Automation Specialist", rule_status: "pass" },
      { title: "Community Manager", rule_status: "pass" },
      { title: "Customer Success Manager", rule_status: "fail" }, // London
    ]);
  });

  it("marks removed jobs closed and detects reposts", async () => {
    const { f } = makeFetch({ [GH]: fixture("greenhouse.json"), [LEVER]: [], [ASHBY]: { jobs: [] } });
    await pollAll(f, morning);
    const gh = fixture("greenhouse.json");
    const without = { jobs: gh.jobs.slice(1) };
    const { f: f2 } = makeFetch({ [GH]: without, [LEVER]: [], [ASHBY]: { jobs: [] } });
    await pollAll(f2, minutes(morning, 5));
    const closed = await db.prepare("SELECT closed_at FROM jobs WHERE job_key = 'greenhouse:acme:1001'").first<{ closed_at: string }>();
    expect(closed?.closed_at).not.toBeNull();

    const reposted = { jobs: [...gh.jobs.slice(1), { ...gh.jobs[0], id: 2001 }] };
    const { f: f3 } = makeFetch({ [GH]: reposted, [LEVER]: [], [ASHBY]: { jobs: [] } });
    await pollAll(f3, minutes(morning, 10));
    const repost = await db
      .prepare("SELECT repost_of, rule_status FROM jobs WHERE job_key = 'greenhouse:acme:2001'")
      .first<{ repost_of: number | null; rule_status: string }>();
    expect(repost?.repost_of).not.toBeNull();
    expect(repost?.rule_status).toBe("pass");
  });

  async function seedThenAddFresh() {
    const { f } = makeFetch({ [GH]: { jobs: [] }, [LEVER]: [], [ASHBY]: { jobs: [] } });
    await pollAll(f, morning);
    const net = makeFetch({
      [GH]: fixture("greenhouse.json"),
      [`${GH}/1001`]: fixture("greenhouse_detail.json"),
      [LEVER]: fixture("lever.json"),
      [ASHBY]: fixture("ashby.json"),
    });
    await pollAll(net.f, minutes(morning, 5));
    return net;
  }

  it("scores, applies the pay adjustment, and fetches Greenhouse descriptions", async () => {
    const net = await seedThenAddFresh();
    const scored = await scorePending(db, fixedScorer(), 10, minutes(morning, 6), net.f);
    expect(scored).toBe(4); // 1001 (Greenhouse remote), Automation, AI Ops, Community
    const gh = await db
      .prepare("SELECT description, pay_min, pay_max, score FROM jobs WHERE job_key = 'greenhouse:acme:1001'")
      .first<{ description: string; pay_min: number; pay_max: number; score: number }>();
    expect(gh?.description).toContain("Help teams adopt AI tools.");
    expect(gh).toMatchObject({ pay_min: 72000, pay_max: 85000, score: 82 });
    const ai = await db.prepare("SELECT score FROM jobs WHERE title = 'AI Operations Associate'").first<{ score: number }>();
    expect(ai?.score).toBe(82); // pay above target adds nothing
  });

  it("zeroes excluded-industry employers and retries scoring errors up to 3 times", async () => {
    const net = await seedThenAddFresh();
    await scorePending(db, fixedScorer({ excluded_industry: true }), 1, minutes(morning, 6), net.f);
    const hc = await db.prepare("SELECT score, alert_status FROM jobs WHERE score IS NOT NULL").first<{ score: number; alert_status: string }>();
    expect(hc).toEqual({ score: 0, alert_status: "none" });

    const failing: Scorer = async () => {
      throw new Error("429");
    };
    for (let i = 0; i < 4; i++) await scorePending(db, failing, 10, minutes(morning, 7 + i), net.f);
    const { results } = await db.prepare("SELECT score_attempts FROM jobs WHERE score IS NULL AND rule_status = 'pass'").all<{ score_attempts: number }>();
    expect(results.every((r) => r.score_attempts === 3)).toBe(true);
  });

  it("stops scoring without using up retries when Claude is out of credits", async () => {
    const net = await seedThenAddFresh();
    const broke: Scorer = async () => {
      throw Object.assign(new Error('400 {"error":{"message":"Your credit balance is too low to access the Anthropic API."}}'), { status: 400 });
    };
    await expect(scorePending(db, broke, 10, minutes(morning, 6), net.f)).rejects.toBeInstanceOf(ClaudeBlocked);
    const { results } = await db.prepare("SELECT score_attempts FROM jobs WHERE rule_status = 'pass'").all<{ score_attempts: number }>();
    expect(results.every((r) => r.score_attempts === 0)).toBe(true);
  });

  it("sends at most 3 alerts an hour, only inside the window", async () => {
    const net = await seedThenAddFresh();
    await scorePending(db, fixedScorer(), 10, minutes(morning, 6), net.f);
    // Add two more queued jobs so there are more than 3 waiting.
    await db.prepare("UPDATE jobs SET alert_status = 'queued', score = 90, tier = 1 WHERE rule_status = 'fail'").run();
    const tg = new Telegram("TOKEN", net.f);

    const night = new Date("2026-12-01T04:00:00Z"); // 10 PM Central
    expect(await dispatchAlerts(db, tg, "42", targeting, night)).toBe(0);

    expect(await dispatchAlerts(db, tg, "42", targeting, minutes(morning, 7))).toBe(3);
    expect(await dispatchAlerts(db, tg, "42", targeting, minutes(morning, 30))).toBe(0);
    expect(await dispatchAlerts(db, tg, "42", targeting, minutes(morning, 68))).toBeGreaterThan(0);

    const messages = net.sent.filter((s) => s.method === "sendMessage");
    expect(messages[0].body.chat_id).toBe("42");
    expect(String(messages[0].body.text)).toContain("score 90");
  });

  it("sends Tier 3 matches in one daily digest", async () => {
    const net = await seedThenAddFresh();
    await scorePending(db, fixedScorer({ tier: 3 }), 10, minutes(morning, 6), net.f);
    const tg = new Telegram("TOKEN", net.f);
    expect(await maybeSendDigest(db, tg, "42", targeting, minutes(morning, 7))).toBe(true);
    expect(await maybeSendDigest(db, tg, "42", targeting, minutes(morning, 60))).toBe(false);
    const digest = net.sent.find((s) => s.method === "sendMessage");
    // Community Manager pays $25-30/hr: the low-pay penalty drops it to 72, still over the 70 bar.
    expect(String(digest?.body.text)).toContain("Daily digest: 4 matches outside live alerts");
    expect(String(digest?.body.text)).toContain("Community Manager");
  });

  it("/demo scores already-posted jobs and sends the best two, labeled as demos", async () => {
    const net = makeFetch({
      [GH]: fixture("greenhouse.json"),
      [`${GH}/1001`]: fixture("greenhouse_detail.json"),
      [LEVER]: fixture("lever.json"),
      [ASHBY]: fixture("ashby.json"),
    });
    await pollAll(net.f, morning); // everything is seeded, nothing is new
    const tg = new Telegram("TOKEN", net.f);
    const night = new Date("2026-12-01T04:00:00Z"); // outside the window on purpose
    const sent = await runDemo(db, tg, "42", fixedScorer(), companies, targeting, night, net.f);
    expect(sent).toBe(2);
    const texts = net.sent.filter((s) => s.method === "sendMessage").map((s) => String(s.body.text));
    expect(texts.every((t) => t.includes("Demo"))).toBe(true);
    const { results } = await db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE alert_status = 'demo'").all<{ n: number }>();
    expect(results[0].n).toBe(2); // not re-sent in the morning, and not counted as real alerts
  });
});

describe("daily recap", () => {
  it("sends one summary just before the window closes", async () => {
    const { maybeSendRecap } = await import("../src/recap");
    const db = makeD1();
    const net = makeFetch({});
    const tg = new Telegram("TOKEN", net.f);
    const at = new Date("2026-12-01T00:56:00Z"); // 5:56 PM Mountain
    await db
      .prepare(
        `INSERT INTO jobs (job_key, company_key, company_name, title, location, remote, url, first_seen_at, last_seen_at,
           seeded, rule_status, score, tier, scored_at, alert_status)
         VALUES ('k1', 'greenhouse:acme', 'Acme', 'Ops Lead', 'Remote - US', 1, 'https://example.com', ?1, ?1, 0, 'pass', 63, 2, ?1, 'none')`,
      )
      .bind(new Date("2026-11-30T16:00:00Z").toISOString())
      .run();

    expect(await maybeSendRecap(db, tg, "42", targeting, new Date("2026-11-30T23:00:00Z"))).toBe(false); // 4 PM
    expect(await maybeSendRecap(db, tg, "42", targeting, at)).toBe(true);
    expect(await maybeSendRecap(db, tg, "42", targeting, minutes(at, 2))).toBe(false); // already sent today
    const text = String(net.sent.find((s) => s.method === "sendMessage")?.body.text);
    expect(text).toContain("New postings found: 1");
    expect(text).toContain("Best match");
    expect(text).toContain("score 63");
  });
  it("still sends that evening if the 5:55 slot was missed, and /recap sends any time", async () => {
    const { maybeSendRecap } = await import("../src/recap");
    const db = makeD1();
    const net = makeFetch({});
    const tg = new Telegram("TOKEN", net.f);
    expect(await maybeSendRecap(db, tg, "42", targeting, new Date("2026-12-01T02:00:00Z"))).toBe(true); // 7 PM
    expect(await maybeSendRecap(db, tg, "42", targeting, new Date("2026-12-01T03:00:00Z"))).toBe(false); // once a day
    expect(await maybeSendRecap(db, tg, "42", targeting, new Date("2026-12-01T22:00:00Z"), { force: true })).toBe(true);
  });
});
