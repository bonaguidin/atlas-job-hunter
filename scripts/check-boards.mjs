// Checks every employer in config/companies.json against its job board and
// prints how many open jobs each has. Exits with an error if any board fails,
// which usually means a wrong slug or a company that changed job boards.
//   node scripts/check-boards.mjs
// It also runs on GitHub whenever config/companies.json changes.
import { readFileSync } from "node:fs";

const { companies } = JSON.parse(readFileSync("config/companies.json", "utf8"));

const URLS = {
  greenhouse: (s) => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`,
  lever: (s) => `https://api.lever.co/v0/postings/${s}?mode=json`,
  ashby: (s) => `https://api.ashbyhq.com/posting-api/job-board/${s}`,
  smartrecruiters: (s) => `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=1`,
};

async function count(c) {
  const url = URLS[c.ats]?.(c.slug);
  if (!url) throw new Error(`unknown ats "${c.ats}"`);
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (c.ats === "lever") return body.length;
  if (c.ats === "smartrecruiters") return body.totalFound;
  return body.jobs.length;
}

const active = companies.filter((c) => !c.paused);
const failed = [];
for (let i = 0; i < active.length; i += 8) {
  const chunk = active.slice(i, i + 8);
  const results = await Promise.allSettled(chunk.map(count));
  results.forEach((r, j) => {
    const c = chunk[j];
    if (r.status === "fulfilled") console.log(`ok    ${String(r.value).padStart(5)}  ${c.name} (${c.ats}:${c.slug})`);
    else {
      failed.push(c);
      console.log(`FAIL         ${c.name} (${c.ats}:${c.slug}): ${r.reason.message}`);
      if (process.env.GITHUB_ACTIONS) console.log(`::error title=Board failed::${c.name} (${c.ats}:${c.slug}): ${r.reason.message}`);
    }
  });
}
console.log(`\n${active.length - failed.length} of ${active.length} boards answered.`);
if (failed.length) process.exit(1);
