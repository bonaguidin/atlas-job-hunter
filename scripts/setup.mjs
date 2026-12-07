// One-command setup: `npm run setup`.
//
// Creates the database, deploys the Worker, stores your keys as Cloudflare
// secrets and connects your Telegram bot. Safe to run again: each step checks
// whether it is already done and skips it.
//
// Before you run it you need (see SETUP.md):
//   - a Cloudflare account (Workers Paid, $5/month, is recommended)
//   - an Anthropic API key (console.anthropic.com)
//   - a Telegram bot token from @BotFather
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const DB_NAME = "atlas";
const TOML = "wrangler.toml";
const PLACEHOLDER = "REPLACE_WITH_YOUR_DATABASE_ID";

// ---------- Small pure helpers (tested in test/setup.test.ts) ----------

/** The database id from `wrangler d1 create` output (TOML or JSON style). */
export function parseDatabaseId(output) {
  return output.match(/database_id["']?\s*[:=]\s*["']([0-9a-f-]{36})["']/i)?.[1] ?? null;
}

/** wrangler.toml with the database id filled in. */
export function setDatabaseId(toml, id) {
  return toml.replace(/database_id\s*=\s*"[^"]*"/, `database_id = "${id}"`);
}

/** The database id currently in wrangler.toml, or null if it is still the placeholder. */
export function currentDatabaseId(toml) {
  const id = toml.match(/database_id\s*=\s*"([^"]*)"/)?.[1];
  return id && id !== PLACEHOLDER ? id : null;
}

/** The id of the named database in `wrangler d1 list --json` output. */
export function databaseIdFromList(output, name) {
  try {
    const list = JSON.parse(output.slice(output.indexOf("[")));
    return list.find((d) => d.name === name)?.uuid ?? null;
  } catch {
    return null;
  }
}

/** The Worker's public URL from `wrangler deploy` output. */
export function parseWorkerUrl(output) {
  return output.match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/i)?.[0] ?? null;
}

/** The chat id of the newest private message to the bot, from Telegram's getUpdates. */
export function chatIdFromUpdates(updates) {
  const msgs = (updates?.result ?? []).map((u) => u.message).filter((m) => m?.chat?.type === "private");
  return msgs.length ? String(msgs.at(-1).chat.id) : null;
}

// ---------- Running things ----------

function wrangler(args, { input, quiet = false } = {}) {
  const r = spawnSync("npx", ["wrangler", ...args], {
    input,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: [input === undefined ? "inherit" : "pipe", "pipe", "pipe"],
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (!quiet) process.stdout.write(r.stdout ?? "");
  return { ok: r.status === 0, out };
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, (a) => res(a.trim())));

/** Asks for a secret without showing what you type. */
function askHidden(q) {
  return new Promise((res) => {
    const write = rl._writeToOutput;
    rl._writeToOutput = (s) => (s.startsWith(q) ? write.call(rl, s) : write.call(rl, "*"));
    rl.question(q, (a) => {
      rl._writeToOutput = write;
      process.stdout.write("\n");
      res(a.trim());
    });
  });
}

const step = (n, text) => console.log(`\n[${n}/6] ${text}`);
const done = (text) => console.log(`  ✓ ${text}`);
function fail(text) {
  console.error(`\n  ✗ ${text}\n\nFix that, then run npm run setup again. Finished steps are skipped.`);
  rl.close();
  process.exit(1);
}

async function telegram(token, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return res.json();
}

// ---------- Steps ----------

async function main() {
  console.log("Atlas setup. This takes about 5 minutes.");

  step(1, "Cloudflare sign-in");
  if (/not authenticated|not logged in/i.test(wrangler(["whoami"], { quiet: true }).out)) {
    console.log("  A browser window will open. Sign in to Cloudflare and allow access.");
    if (!wrangler(["login"]).ok) fail("Cloudflare sign-in didn't finish.");
  }
  done("signed in to Cloudflare");

  step(2, "Database");
  let toml = readFileSync(TOML, "utf8");
  if (currentDatabaseId(toml)) {
    done(`already set up (${currentDatabaseId(toml)})`);
  } else {
    let r = wrangler(["d1", "create", DB_NAME], { quiet: true });
    let id = parseDatabaseId(r.out);
    if (!id && /already exists/i.test(r.out)) {
      // Made by an earlier run that stopped before saving the id.
      id = databaseIdFromList(wrangler(["d1", "list", "--json"], { quiet: true }).out, DB_NAME);
    }
    if (!id) fail(`Couldn't create the database:\n${r.out.slice(-600)}`);
    toml = setDatabaseId(toml, id);
    writeFileSync(TOML, toml);
    done(`created database "${DB_NAME}" and saved its id in wrangler.toml`);
  }
  if (!wrangler(["d1", "migrations", "apply", DB_NAME, "--remote"], { input: "y\n", quiet: true }).ok) {
    fail("Couldn't set up the database tables (wrangler d1 migrations apply).");
  }
  done("database tables are ready");

  step(3, "Deploy");
  const deploy = wrangler(["deploy"], { quiet: true });
  const url = parseWorkerUrl(deploy.out);
  if (!deploy.ok || !url) fail(`Deploy failed:\n${deploy.out.slice(-800)}`);
  done(`Atlas is live at ${url} (it starts working once your keys are in)`);

  step(4, "Keys");
  const existing = wrangler(["secret", "list"], { quiet: true }).out;
  const has = (name) => existing.includes(`"${name}"`);
  let botToken = process.env.TELEGRAM_BOT_TOKEN ?? "";
  if (has("ANTHROPIC_API_KEY")) done("Anthropic key already saved");
  else {
    const key = await askHidden("  Paste your Anthropic API key (starts with sk-ant-): ");
    if (!key.startsWith("sk-ant-")) fail("That doesn't look like an Anthropic API key.");
    if (!wrangler(["secret", "put", "ANTHROPIC_API_KEY"], { input: key, quiet: true }).ok) fail("Couldn't save the Anthropic key.");
    done("Anthropic key saved");
  }
  if (!botToken) botToken = await askHidden("  Paste your Telegram bot token from @BotFather: ");
  const me = await telegram(botToken, "getMe");
  if (!me.ok) fail("Telegram didn't accept that bot token. Copy it again from @BotFather.");
  if (!has("TELEGRAM_BOT_TOKEN")) {
    if (!wrangler(["secret", "put", "TELEGRAM_BOT_TOKEN"], { input: botToken, quiet: true }).ok) fail("Couldn't save the bot token.");
  }
  done(`bot token saved (@${me.result.username})`);
  const webhookSecret = randomBytes(24).toString("hex");
  if (!wrangler(["secret", "put", "TELEGRAM_WEBHOOK_SECRET"], { input: webhookSecret, quiet: true }).ok) {
    fail("Couldn't save the webhook secret.");
  }
  done("webhook secret made and saved");

  step(5, "Your Telegram chat");
  if (has("TELEGRAM_CHAT_ID")) done("chat already linked");
  else {
    // getUpdates only works while no webhook is set, so clear any old one first.
    await telegram(botToken, "deleteWebhook");
    console.log(`  Open Telegram, find @${me.result.username}, and send it any message (for example "hi").`);
    let chatId = null;
    for (let i = 0; i < 60 && !chatId; i++) {
      chatId = chatIdFromUpdates(await telegram(botToken, "getUpdates", { timeout: 5 }));
    }
    if (!chatId) fail("No message reached the bot within 5 minutes.");
    if (!wrangler(["secret", "put", "TELEGRAM_CHAT_ID"], { input: chatId, quiet: true }).ok) fail("Couldn't save your chat id.");
    done("chat linked");
  }

  step(6, "Connect Telegram to Atlas");
  const hook = await telegram(botToken, "setWebhook", {
    url: `${url}/telegram`,
    secret_token: webhookSecret,
    allowed_updates: ["message", "callback_query"],
  });
  if (!hook.ok) fail(`Telegram didn't accept the webhook: ${hook.description}`);
  done("Telegram now talks to Atlas");

  console.log(`
All set. Send /help to @${me.result.username} to see what Atlas can do, and
/demo to score a few jobs right now. New postings start arriving as alerts
once the boards have been read once (about 10 minutes): Atlas only alerts on
jobs posted after it started watching.

To change what you're looking for, edit profile/targeting.yaml and run
npm run deploy.`);
  rl.close();
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/setup.mjs")) {
  main().catch((err) => fail(String(err?.message ?? err)));
}
