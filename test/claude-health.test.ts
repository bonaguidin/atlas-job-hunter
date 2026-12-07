import { describe, expect, it } from "vitest";
import { claudeProblem, markBlocked, readBlocked, syncClaudeAlert } from "../src/claude-health";
import { targeting } from "./targeting";
import { Telegram } from "../src/telegram";
import { makeD1 } from "./d1";

function fakeTelegram() {
  const texts: string[] = [];
  const f = (async (_url: string, init?: RequestInit) => {
    texts.push(JSON.parse(String(init?.body)).text);
    return Response.json({ ok: true, result: { message_id: 1 } });
  }) as unknown as typeof fetch;
  return { tg: new Telegram("TOKEN", f), texts };
}

const at = (iso: string) => new Date(iso);

describe("claude health", () => {
  it("recognizes account problems and ignores passing ones", () => {
    expect(claudeProblem(new Error("400 Your credit balance is too low to access the Anthropic API."))).toBe("credits");
    expect(claudeProblem(new Error("400 You have reached your specified API usage limits."))).toBe("spend_limit");
    expect(claudeProblem(Object.assign(new Error("invalid x-api-key"), { status: 401 }))).toBe("bad_key");
    expect(claudeProblem(Object.assign(new Error("rate limited"), { status: 429 }))).toBeNull();
    expect(claudeProblem(Object.assign(new Error("Overloaded"), { status: 529 }))).toBeNull();
  });

  it("alerts once in the window, reminds after a day, and says when it recovers", async () => {
    const db = makeD1();
    const { tg, texts } = fakeTelegram();
    await markBlocked(db, "credits", "credit balance is too low", at("2026-12-02T04:00:00Z")); // 9 PM Mountain

    expect(await syncClaudeAlert(db, tg, "42", targeting, at("2026-12-02T04:01:00Z"), false)).toBeNull(); // night: wait
    expect(await syncClaudeAlert(db, tg, "42", targeting, at("2026-12-02T15:00:00Z"), false)).toBe("down"); // 8 AM
    expect(texts[0]).toContain("out of API credits");
    expect(await syncClaudeAlert(db, tg, "42", targeting, at("2026-12-02T20:00:00Z"), false)).toBeNull(); // same day: quiet
    await markBlocked(db, "credits", "still broke", at("2026-12-03T15:00:00Z"));
    expect(await syncClaudeAlert(db, tg, "42", targeting, at("2026-12-03T15:05:00Z"), false)).toBe("down"); // next day
    expect(await syncClaudeAlert(db, tg, "42", targeting, at("2026-12-03T16:00:00Z"), true)).toBe("recovered");
    expect(texts.at(-1)).toContain("working again");
    expect(await readBlocked(db)).toBeNull();
  });

  it("clears silently when Claude recovers before you were told", async () => {
    const db = makeD1();
    const { tg, texts } = fakeTelegram();
    await markBlocked(db, "bad_key", "401", at("2026-12-02T04:00:00Z"));
    expect(await syncClaudeAlert(db, tg, "42", targeting, at("2026-12-02T05:00:00Z"), true)).toBeNull();
    expect(texts).toHaveLength(0);
    expect(await readBlocked(db)).toBeNull();
  });
});
