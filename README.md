# Atlas Job Hunter

**A headless AI job hunter that watches company job boards for you, tells you
which new postings are worth your time, and tailors your resume when you
decide to apply.**

You don't open an app. Atlas runs in the cloud every minute, and the only
thing you see is a Telegram message when a job is a real fit:

<p align="center">
  <img src="docs/images/telegram-alert.png" alt="A Telegram alert from Atlas: job title, company, pay, a fit score with a one-line reason, and buttons for Open posting, Applying + resume, Skip and Not for me. Below it, the tailored resume notes and PDF." width="420">
</p>


https://github.com/user-attachments/assets/18bf7a8c-3227-4f32-9006-9cb825c26c83


## What it does

1. **Watches 128 employers' job boards** (Greenhouse, Lever, Ashby,
   SmartRecruiters), each about every 10 minutes. It alerts only on jobs posted
   after it started watching, so you see them in the first hour, not the first week.
2. **Filters for free.** Titles you'd never take, pay under your floor,
   industries you avoid and places you can't work are dropped before any AI is involved.
3. **Scores the rest with Claude.** It reads the full job description
   against your resume and goals, and answers one question: *is this worth
   applying to?* You get a 0 to 100 score and a one-line reason. Pay below
   your target lowers the score; pay above it doesn't raise it.
4. **Alerts you during your hours**, up to 3 an hour, best first. Good jobs
   outside your main targets wait for a morning digest, and an evening recap
   says what was found, so a quiet day reads as "nothing good yet", not "broken".
5. **Tailors your resume in about 2 minutes.** Tap **Applying + resume** and
   you get a one-page PDF and a Word file built for that posting.

## Resumes that can't make things up

Tailoring picks and rewords lines from your **fact bank**, a list of
everything true about your work. Every line Claude writes must cite the facts
it came from, and code checks it before you see it:

- every number in a bullet must appear in the facts it cites
- facts marked *confirm* or *needs a number* can't be used until you fix them
- a fact from one job can't show up under another
- skills and certifications come only from your own lists
- no degree claims unless you listed one

A line that fails gets one retry with the problems spelled out. If it fails
again it's dropped, and Atlas tells you. The notes say what the posting asks
for that your facts can't back up, which is worth knowing before an interview.

<p align="center">
  <img src="docs/images/sample-resume.png" alt="A one-page tailored resume for Casey Lin, the made-up demo person" width="520">
</p>

## Set it up

About 20 minutes, no coding. Costs about **$15 to $35 a month**: $5 for
Cloudflare Workers Paid, and $10 to $30 of Claude API use at the default cap of
150 jobs scored a day.

**The easy way:** open [SETUP_PROMPT.md](SETUP_PROMPT.md), copy the prompt
into Claude, ChatGPT or Gemini, and follow along. It interviews you (or reads
your resume), writes your profile files, and walks you through each step.

**The direct way:** follow [SETUP.md](SETUP.md). The short version:

```bash
npm install
npm run setup   # signs in to Cloudflare, creates the database, deploys,
                # asks for your keys, and links your Telegram chat
```

Then send `/demo` to your bot to see a scored job right away.

## Make it yours

Everything about you lives in four files in `profile/`, and the employers in
`config/companies.json`. The sample profile is **Casey Lin**, a made-up
operations coordinator in Denver.

Atlas uses Claude, Telegram and Cloudflare. If you'd rather use GPT or Gemini,
Discord or email, or host it somewhere else, see
[docs/ALTERNATIVES.md](docs/ALTERNATIVES.md): each option has a difficulty
rating and the files to change. [docs/ADD-ONS.md](docs/ADD-ONS.md) covers
features from the original build that aren't included here: application
follow-ups, a weekly "worth a look" list, cheaper pre-screening, more job
sources, and what was learned building each.

## How it works

```mermaid
flowchart LR
  A[Job boards] -->|every minute, a slice| B[New postings]
  B --> C{Free filters}
  C -->|pass| D[Claude scores fit]
  D -->|over your bar| E[Telegram alert]
  D -->|good, off-target| F[Morning digest]
  E -->|Applying + resume| G[Claude tailors]
  G --> H{Fact checks}
  H --> I[PDF + Word in Telegram]
```

A Cloudflare Worker in TypeScript with a D1 (SQLite) database. A cron trigger
runs every minute. Each run polls about a tenth of the employers, scores a few
new jobs, sends due alerts, and builds any queued resumes. Every step runs on
its own, so one broken job board never stops the evening recap.
[CLAUDE.md](CLAUDE.md) maps the code.

```bash
npm test          # 76 tests: parsers, rules, scoring, alerts, tailoring checks
npm run typecheck
```

## Why I built it

I built Atlas for my own job search. I wanted to hear about the right jobs in
the first hour, skip the wrong ones without reading them, and never send a
resume that claimed something I couldn't back up in an interview. This is that
system with my details taken out.

It's provided as is, and I'm not maintaining it. Fork it and make it yours.

## License

MIT. See [LICENSE](LICENSE).
