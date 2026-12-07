import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { loadProfile } from "../scripts/build-config.mjs";
import { buildBlocks, fileStem } from "../src/resume-doc";
import { renderPdf } from "../src/render-pdf";
import { renderDocx } from "../src/render-docx";
import { buildTailorSystem, checkTailored as check, dropBadLines as drop, jsonSchema, numbersIn, type Fact, type Frame, type Tailored } from "../src/tailor";
import { processTailorQueue, requestTailor, tailorResume } from "../src/tailor-run";
import { Telegram } from "../src/telegram";
import { makeD1 } from "./d1";

// A frozen copy of the sample profile, so editing profile/ never breaks these tests.
const fixture = loadProfile("test/fixtures/profile") as { frame: Frame; facts: Fact[]; resume: string };
const { frame, facts } = fixture;
const profile = { frame, facts, baseline: "" };
const checkTailored = (t: Tailored) => check(t, frame, facts);
const dropBadLines = (t: Tailored) => drop(t, frame, facts);
const good = JSON.parse(readFileSync("test/fixtures/profile/tailored_sample.json", "utf8")) as Tailored;
const clone = (): Tailored => JSON.parse(JSON.stringify(good));
const job = { company_name: "Acme", title: "Operations Analyst", location: "Remote", description: "Run day-to-day operations." };

describe("fact bank", () => {
  it("blocks facts that still need you", () => {
    const blocked = facts.filter((f) => !f.usable).map((f) => f.text);
    expect(blocked.some((t) => t.startsWith("Improved volunteer retention"))).toBe(true); // needs a number
    expect(blocked.some((t) => t.startsWith("Led the switch"))).toBe(true); // confirm
    expect(blocked.some((t) => t.includes("board game"))).toBe(true); // hobby only
    expect(facts.find((f) => f.text.startsWith("Moved volunteer scheduling"))?.usable).toBe(true);
  });

  it("schema enums come from the frame", () => {
    const s = jsonSchema(frame) as any;
    expect(s.properties.experience.items.properties.role_id.enum).toEqual(frame.roles.map((r) => r.id));
  });

  it("builds the prompt from the frame: name, bullet counts, degree rule", () => {
    const sys = buildTailorSystem(frame, facts);
    expect(sys).toContain("Casey Lin's one-page resume");
    expect(sys).toContain("fra_coordinator: 3 to 5 bullets");
    expect(sys).toContain("corner_grind: 0 to 1 bullet, only when they help this job");
    expect(sys).toContain("Never claim any other degree");
    const noDegree = buildTailorSystem({ ...frame, education: [] }, facts);
    expect(noDegree).toContain("Never claim or imply a degree");
  });
});

describe("checkTailored", () => {
  it("passes a clean resume", () => {
    expect(checkTailored(good)).toEqual([]);
  });

  it("catches a number the cited facts don't contain", () => {
    const t = clone();
    t.experience[0].bullets[0].text = "Moved scheduling online, lifting retention 40%.";
    expect(checkTailored(t).join()).toContain("number 40");
  });

  it("catches blocked facts, wrong-role facts, and unknown ids", () => {
    const t = clone();
    const blockedId = facts.find((f) => !f.usable)!.id;
    t.experience[0].bullets[0].fact_ids = [blockedId];
    t.experience[2].bullets[0].fact_ids = ["F4"]; // a coordinator fact under the coffee shop
    t.recognition[0].fact_ids = ["F1000"];
    const p = checkTailored(t).join("\n");
    expect(p).toContain("blocked fact");
    expect(p).toContain("belongs to");
    expect(p).toContain("unknown fact id F1000");
  });

  it("catches project lines built from another project's facts", () => {
    const t = clone();
    t.projects[1].fact_ids = ["F12"]; // Food Share fact on the wiki line
    expect(checkTailored(t).join()).toContain("project team_wiki");
  });

  it("catches degree claims when no education is listed, and off-list skills", () => {
    const t = clone();
    t.summary = "Operations leader with a bachelor's degree.";
    t.skills[0].items.push("Kubernetes");
    expect(checkTailored(t).join("\n")).toContain("Kubernetes");
    expect(checkTailored(t).join("\n")).not.toContain("degree");
    const p = check(t, { ...frame, education: [] }, facts).join("\n");
    expect(p).toContain("summary: mentions a degree");
  });

  it("dropBadLines keeps only clean lines", () => {
    const t = clone();
    t.experience[0].bullets[0].text = "Saved $2M a year.";
    const d = dropBadLines(t);
    expect(d.experience[0].bullets).toHaveLength(good.experience[0].bullets.length - 1);
    expect(checkTailored(d)).toEqual([]);
  });

  it("reads numbers the way resumes write them", () => {
    expect(numbersIn("1,000–2,000 records, 85–90%, #1, about 15%")).toEqual(["1000", "2000", "85", "90", "1", "15"]);
  });
});

describe("rendering", () => {
  it("fits the sample on one page at a readable size, and builds a Word file", async () => {
    const blocks = buildBlocks(good, frame);
    const pdf = await renderPdf(blocks, "t");
    expect(pdf.pages).toBe(1);
    expect(pdf.fontSize).toBeGreaterThanOrEqual(9.5);
    expect(new TextDecoder().decode(pdf.bytes.slice(0, 5))).toBe("%PDF-");
    const docx = await renderDocx(blocks, pdf.fontSize);
    expect(docx[0]).toBe(0x50); // zip "PK"
  });

  it("prints roles in date order whatever order the model used", () => {
    const t = clone();
    t.experience.reverse();
    const roles = buildBlocks(t, frame).filter((b) => b.kind === "role").map((b) => (b as { right: string }).right);
    expect(roles).toEqual(["2022 to present", "2020 to 2022", "2017 to 2020"]);
  });

  it("spills to a second page (and says so) when far too long", async () => {
    const t = clone();
    for (let i = 0; i < 6; i++) t.experience[0].bullets.push(...good.experience[0].bullets);
    const pdf = await renderPdf(buildBlocks(t, frame));
    expect(pdf.pages).toBeGreaterThan(1);
    expect(pdf.overflowLines).toBeGreaterThan(0);
  });

  it("drops characters standard fonts can't draw instead of failing", async () => {
    const t = clone();
    t.summary = "Builds tools → ships them ✅ 日本.";
    await expect(renderPdf(buildBlocks(t, frame))).resolves.toMatchObject({ pages: 1 });
  });

  it("prints education from the frame", () => {
    const text = JSON.stringify(buildBlocks(good, frame));
    expect(text).toContain("Education");
    expect(text).toContain("University of Northern Colorado");
    expect(JSON.stringify(buildBlocks(good, { ...frame, education: [] }))).not.toContain("Education");
  });

  it("names files sensibly", () => {
    expect(fileStem("Casey Lin", "Acme, Inc.", "Ops / Enablement Lead (Remote)")).toBe("Casey_Lin_Resume_Acme_Inc_Ops_Enablement_Lead_Remote");
  });
});

describe("tailorResume", () => {
  it("retries once with the problems, then uses the clean answer", async () => {
    const prompts: string[] = [];
    const bad = clone();
    bad.experience[0].bullets[0].text = "Cut costs 50%.";
    const answers = [bad, good];
    const r = await tailorResume(
      job,
      async (_s, u) => {
        prompts.push(u);
        return answers.shift()!;
      },
      profile,
    );
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("number 50");
    expect(r.problems).toEqual([]);
    expect(r.pages).toBe(1);
  });

  it("drops lines that fail twice and reports them", async () => {
    const bad = clone();
    bad.experience[0].bullets[0].text = "Cut costs 50%.";
    const r = await tailorResume(job, async () => JSON.parse(JSON.stringify(bad)), profile);
    expect(r.problems.length).toBe(1);
    expect(r.tailored.experience[0].bullets.some((b) => b.text.includes("50%"))).toBe(false);
  });
});

describe("tailor queue", () => {
  const now = new Date("2026-12-01T16:00:00Z");

  async function seedJob(db: D1Database) {
    await db
      .prepare(
        `INSERT INTO jobs (job_key, company_key, company_name, title, location, url, description, first_seen_at, last_seen_at)
         VALUES ('lever:acme:1', 'lever:acme', 'Acme', 'Operations Analyst', 'Remote', 'https://x.test/1', 'Run day-to-day operations.', ?1, ?1)`,
      )
      .bind(now.toISOString())
      .run();
    return 1;
  }

  function fakeTelegram() {
    const calls: { method: string; body: unknown }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      const method = String(url).split("/").pop()!;
      calls.push({ method, body: init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : JSON.parse(String(init.body)) });
      return Response.json({ ok: true, result: { message_id: calls.length } });
    }) as unknown as typeof fetch;
    return { tg: new Telegram("T", f), calls, f };
  }

  it("queues once, tailors on the next run, and sends PDF, Word and notes", async () => {
    const db = makeD1();
    const id = await seedJob(db);
    expect(await requestTailor(db, id, now)).toBe(true);
    expect(await requestTailor(db, id, now)).toBe(false); // double tap

    const { tg, calls, f } = fakeTelegram();
    const sent = await processTailorQueue(db, tg, "42", async () => clone(), "m", now, f, profile);
    expect(sent).toBe(1);
    expect(calls.map((c) => c.method)).toEqual(["sendDocument", "sendDocument", "sendMessage"]);
    const pdf = (calls[0].body as Record<string, File>).document;
    expect(pdf.name).toBe("Casey_Lin_Resume_Acme_Operations_Analyst.pdf");
    expect(String((calls[2].body as { text: string }).text)).toContain("Tailored for Operations Analyst");

    const row = await db.prepare("SELECT tailor_status FROM jobs WHERE id = 1").first<{ tailor_status: string }>();
    expect(row?.tailor_status).toBe("done");
    const saved = await db.prepare("SELECT COUNT(*) AS n FROM tailored_resumes").first<{ n: number }>();
    expect(saved?.n).toBe(1);

    // Nothing left to do; "Tailor again" re-queues a finished job.
    expect(await processTailorQueue(db, tg, "42", async () => clone(), "m", now, f, profile)).toBe(0);
    expect(await requestTailor(db, id, now)).toBe(true);
  });

  it("puts a failed attempt back, and gives up with a message after 3", async () => {
    const db = makeD1();
    const id = await seedJob(db);
    await requestTailor(db, id, now);
    const { tg, calls, f } = fakeTelegram();
    const boom = async (): Promise<Tailored> => {
      throw new Error("overloaded");
    };
    for (let i = 0; i < 3; i++) await expect(processTailorQueue(db, tg, "42", boom, "m", now, f, profile)).rejects.toThrow("overloaded");
    await processTailorQueue(db, tg, "42", boom, "m", now, f, profile);
    const row = await db.prepare("SELECT tailor_status, tailor_attempts FROM jobs WHERE id = 1").first<Record<string, unknown>>();
    expect(row).toMatchObject({ tailor_status: "failed", tailor_attempts: 3 });
    expect(calls.filter((c) => c.method === "sendMessage")).toHaveLength(1);
    expect(JSON.stringify(calls.at(-1)?.body)).toContain("overloaded");
  });
});
