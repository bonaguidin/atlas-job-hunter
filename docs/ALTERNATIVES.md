# Alternatives

Atlas ships with one setup that's tested end to end: **Claude** for scoring
and tailoring, **Telegram** for alerts, **Cloudflare Workers** for hosting.
Everything below is possible, but not built. Each option says how hard it is
and which files change, so you (or an AI coding assistant) can do it.

**Difficulty:** 🟢 Easy: a settings change, minutes. 🟡 Medium: one or two
files rewritten, an afternoon with an AI assistant. 🔴 Hard: a real port, a
weekend or more.

## AI model

Two functions call the model: `claudeScorer` in `src/score.ts` and
`claudeTailorer` in `src/tailor.ts`. Both send a system prompt and ask for
JSON that matches a schema. `src/claude-health.ts` reads Anthropic's error
messages to spot "out of credits" and similar.

| Option | Difficulty | Notes |
| --- | --- | --- |
| A different Claude model | 🟢 | Change `SCORING_MODEL` or `TAILOR_MODEL` in `wrangler.toml`. Haiku is cheaper but scores looser; see the cheaper scoring add-on. |
| OpenAI (GPT) | 🟡 | Swap both functions for OpenAI's structured outputs (JSON schema). Update the error checks in `claude-health.ts`. |
| Google Gemini | 🟡 | Same swap, using Gemini's response schema. A free tier exists but has tight rate limits. Check its data-use terms before sending your resume. |
| OpenRouter (many models, one key) | 🟡 | OpenAI-style API. JSON schema support varies by model, so pick one that supports it. |
| A model on your own computer (Ollama) | 🔴 | A cloud Worker can't reach your computer. You'd need a tunnel, or run Atlas on your own machine too (see Hosting). |

Quality note: scoring and tailoring lean on the model following a strict JSON
schema and fact rules. Smaller models drift more. Tailoring's fact checks
still catch made-up numbers, but you'll see more lines dropped.

## Where alerts go

`src/telegram.ts` sends messages, files and buttons. `handleTelegram` in
`src/index.ts` receives button taps and commands. Step 5 and 6 of
`scripts/setup.mjs` link the chat.

| Option | Difficulty | Notes |
| --- | --- | --- |
| Discord | 🟡 | A bot with an interactions endpoint. Buttons map well, but you must verify Discord's request signatures. |
| Slack | 🟡 | A Slack app with interactivity and Block Kit buttons. Verify Slack's signing secret. |
| Email, alerts only | 🟢 | Send with an email API (Resend, Postmark, Mailgun). No buttons, so no Applying + resume. |
| Email with buttons | 🟡 | Buttons become links back to the Worker with a signed token per job. Resumes go out as attachments. |
| SMS (Twilio) | 🟡 | Costs per message. No buttons: reply with a keyword ("APPLY 12"). No PDFs. |
| WhatsApp | 🔴 | Needs Meta business verification and approved message templates. |

## Hosting

Atlas is a Cloudflare Worker with a D1 (SQLite) database, run every minute
by a cron trigger.

| Option | Difficulty | Notes |
| --- | --- | --- |
| Cloudflare Workers Paid | 🟢 | The default. $5 a month. |
| Cloudflare free plan | 🟢 | No changes needed, but each run gets 10 ms of CPU. Resume PDFs and big boards go over, so it fails at random. Fine for a trial. |
| Your own computer or a Raspberry Pi | 🔴 | Swap the Worker entry for a Node process with a scheduler and SQLite. Telegram needs a public URL for buttons, or switch to long polling. The computer must stay on. |
| GitHub Actions on a schedule | 🔴 | Free for public repos, but runs at most every 5 minutes and can't receive button taps. You'd need somewhere to keep the database. |
| Vercel, Render, Railway, Fly | 🔴 | Different cron and database setups on each. Doable, but a port. |

## Job sources

Readers live in `src/sources/`, one per job board type. Each turns a board's
API into a list of jobs (`FetchedJob` in `src/types.ts`).

| Option | Difficulty | Notes |
| --- | --- | --- |
| More Greenhouse, Lever, Ashby or SmartRecruiters employers | 🟢 | Add lines to `config/companies.json`. See `config/README.md`. |
| Workable, Recruitee, Teamtailor and other ATSs with public JSON | 🟡 | Write a reader like `src/sources/lever.ts`, add it to `src/sources/index.ts`, and save a sample response in `test/fixtures/`. |
| Workday, and big companies' own career sites | 🔴 | See ADD-ONS.md. Workday blocks requests from Cloudflare. |
| LinkedIn, Indeed | Don't | Scraping them breaks their terms and gets blocked. The alert-email add-on is the safe way. |
