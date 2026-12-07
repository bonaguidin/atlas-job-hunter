// Turns profile/targeting.yaml and profile/resume.md into JSON the Worker
// imports. Runs before deploy and before tests, so the profile files stay the
// single source of truth.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { parse } from "yaml";

const targeting = parse(readFileSync("profile/targeting.yaml", "utf8"));
const resume = readFileSync("profile/resume.md", "utf8");

mkdirSync("src/generated", { recursive: true });
writeFileSync("src/generated/targeting.json", JSON.stringify(targeting, null, 2) + "\n");
writeFileSync("src/generated/resume.json", JSON.stringify({ markdown: resume }) + "\n");
console.log("build-config: wrote targeting.json, resume.json");
