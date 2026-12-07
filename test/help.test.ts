import { describe, expect, it } from "vitest";
import { targeting } from "./targeting";
import { COMMANDS, helpText, syncCommands } from "../src/help";
import { Telegram } from "../src/telegram";
import { makeD1 } from "./d1";

describe("help", () => {
  it("lists every command and the live alert settings", () => {
    const text = helpText(targeting);
    for (const c of COMMANDS) expect(text).toContain(`/${c.command}:`);
    expect(text).toContain(`scoring ${targeting.alerts.min_score}+`);
    expect(text).toContain("8 AM to 6 PM");
  });

  it("registers the command menu once, and again only when it changes", async () => {
    const db = makeD1();
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url.split("/").pop()!);
      return Response.json({ ok: true, result: true });
    }) as unknown as typeof fetch;
    const tg = new Telegram("TOKEN", f);
    expect(await syncCommands(db, tg)).toBe(true);
    expect(await syncCommands(db, tg)).toBe(false);
    expect(calls).toEqual(["setMyCommands"]);
  });
});
