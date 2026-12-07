// The parsing in scripts/setup.mjs. The rest of setup talks to Cloudflare and
// Telegram, so it is checked by running it, not here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  chatIdFromUpdates,
  currentDatabaseId,
  databaseIdFromList,
  parseDatabaseId,
  parseWorkerUrl,
  setDatabaseId,
} from "../scripts/setup.mjs";

const ID = "0b9f3c1e-6d2a-4f6e-9a51-2c7e8d4b1a90";

describe("setup", () => {
  it("reads the database id from wrangler d1 create, in TOML or JSON form", () => {
    expect(parseDatabaseId(`[[d1_databases]]\nbinding = "DB"\ndatabase_name = "atlas"\ndatabase_id = "${ID}"`)).toBe(ID);
    expect(parseDatabaseId(`{ "binding": "DB", "database_name": "atlas", "database_id": "${ID}" }`)).toBe(ID);
    expect(parseDatabaseId("✘ [ERROR] A database with that name already exists")).toBeNull();
  });

  it("finds an existing database by name", () => {
    const out = `⛅️ wrangler\n[{"uuid":"${ID}","name":"atlas"},{"uuid":"x","name":"other"}]`;
    expect(databaseIdFromList(out, "atlas")).toBe(ID);
    expect(databaseIdFromList("not json", "atlas")).toBeNull();
  });

  it("fills the id into wrangler.toml and knows when it is still the placeholder", () => {
    const toml = readFileSync("wrangler.toml", "utf8");
    expect(currentDatabaseId(toml)).toBeNull();
    const filled = setDatabaseId(toml, ID);
    expect(currentDatabaseId(filled)).toBe(ID);
    expect(filled.split("\n").length).toBe(toml.split("\n").length);
  });

  it("reads the Worker URL from wrangler deploy", () => {
    const out = "Uploaded atlas (3.1 sec)\nDeployed atlas triggers (0.4 sec)\n  https://atlas.casey-lin.workers.dev\n  schedule: * * * * *";
    expect(parseWorkerUrl(out)).toBe("https://atlas.casey-lin.workers.dev");
  });

  it("takes the chat id from the newest private message", () => {
    const updates = {
      ok: true,
      result: [
        { message: { chat: { id: -100, type: "group" } } },
        { message: { chat: { id: 111, type: "private" } } },
        { message: { chat: { id: 222, type: "private" } } },
      ],
    };
    expect(chatIdFromUpdates(updates)).toBe("222");
    expect(chatIdFromUpdates({ ok: true, result: [] })).toBeNull();
  });
});
