import type { Targeting } from "./config";
import type { Telegram } from "./telegram";

/** Atlas's commands. Also registered with Telegram so they show in the "/" menu. */
export const COMMANDS: { command: string; description: string }[] = [
  { command: "help", description: "What Atlas can do: commands, buttons and scheduled messages" },
  { command: "status", description: "Last run, job counts, failing feeds, Claude problems" },
  { command: "recap", description: "Send today's recap now instead of this evening" },
  { command: "demo", description: "Score a few already-posted jobs as a test" },
];

const to12h = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};

/** The /help message, built from targeting so the numbers stay true when settings change. */
export function helpText(t: Targeting): string {
  const a = t.alerts;
  const [start, end] = a.window_local.map(to12h);
  return [
    "<b>Atlas commands</b>",
    ...COMMANDS.map((c) => `/${c.command}: ${c.description}`),
    "",
    "<b>Buttons on a job alert</b>",
    "Applying + resume: logs it and sends a tailored 1-page resume (PDF and Word) in about 2 minutes",
    "Skip: not now",
    "Not for me: wrong kind of job (saved, so you can tune the bar later)",
    "Tailor again (on a resume): makes a fresh version",
    "",
    "<b>What arrives on its own</b>",
    `Job alerts scoring ${a.min_score}+ (${a.relocation_min ?? a.min_score}+ if it needs a move), ${start} to ${end}, at most ${a.max_per_hour} an hour`,
    `Daily digest at ${start}: good jobs outside your target roles`,
    `Evening recap around ${end}: what was found and scored today`,
    "Warnings when Claude credits run out or a job feed keeps failing",
  ].join("\n");
}

/** Registers COMMANDS with Telegram once per change, so the "/" menu stays current after deploys. */
export async function syncCommands(db: D1Database, tg: Telegram): Promise<boolean> {
  const want = JSON.stringify(COMMANDS);
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'bot_commands'").first<{ value: string }>();
  if (row?.value === want) return false;
  await tg.setMyCommands(COMMANDS);
  await db
    .prepare("INSERT INTO meta (key, value) VALUES ('bot_commands', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1")
    .bind(want)
    .run();
  return true;
}
