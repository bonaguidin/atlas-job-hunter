// Turns the profile files into JSON the Worker imports. Runs before deploy and
// before tests, so the profile files stay the single source of truth.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { parse } from "yaml";

/**
 * Reads every table row under a "## " heading into a fact with a stable-per-build
 * id (F1, F2, ...). A fact is usable for tailoring unless its status says it
 * still needs you ("confirm", "needs a number", "needs detail") or "Best for"
 * says hobby only.
 */
export function parseFactBank(md) {
  const out = [];
  let section = "";
  let header = null;
  for (const line of md.split("\n")) {
    if (line.startsWith("## ")) {
      section = line.slice(3).trim();
      header = null;
      continue;
    }
    if (!line.trim().startsWith("|")) {
      header = null;
      continue;
    }
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    if (!header) {
      header = cells.map((c) => c.toLowerCase());
      continue;
    }
    if (cells.every((c) => /^-+$/.test(c))) continue;
    const get = (name) => cells[header.indexOf(name)] ?? "";
    const text = get("fact");
    const status = get("status");
    const bestFor = get("best for");
    const s = status.toLowerCase();
    const blocked =
      /\bconfirm\b(?!ed)/.test(s) || s.includes("needs a number") || s.includes("needs detail") || /hobby only/i.test(bestFor);
    out.push({ id: `F${out.length + 1}`, section, text, status, best_for: bestFor, usable: !blocked });
  }
  return out;
}

export function loadProfile(dir = "profile") {
  return {
    targeting: parse(readFileSync(`${dir}/targeting.yaml`, "utf8")),
    resume: readFileSync(`${dir}/resume.md`, "utf8"),
    frame: parse(readFileSync(`${dir}/resume_frame.yaml`, "utf8")),
    facts: parseFactBank(readFileSync(`${dir}/fact_bank.md`, "utf8")),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { targeting, resume, frame, facts } = loadProfile();
  mkdirSync("src/generated", { recursive: true });
  writeFileSync("src/generated/targeting.json", JSON.stringify(targeting, null, 2) + "\n");
  writeFileSync("src/generated/resume.json", JSON.stringify({ markdown: resume }) + "\n");
  writeFileSync("src/generated/tailor.json", JSON.stringify({ frame, facts }, null, 2) + "\n");
  console.log(`build-config: wrote targeting.json, resume.json, tailor.json (${facts.length} facts, ${facts.filter((f) => f.usable).length} usable)`);
}
