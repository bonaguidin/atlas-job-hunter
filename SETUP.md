# Setting up Atlas

About 20 minutes, most of it making accounts. You don't need to write code.

## What it costs

| | Cost |
| --- | --- |
| Cloudflare Workers Paid (runs Atlas) | $5 a month |
| Claude API (scores jobs, tailors resumes) | about $10 to $30 a month at the default cap of 150 jobs scored a day |
| Telegram | free |

Cloudflare's free plan limits each run to 10 ms of computer time. Reading
large job boards and building resume PDFs go past that, so on the free plan
Atlas fails at random. You can try it free first, but plan on the $5 plan.

## 1. Get the accounts and keys

1. **Node.js 22 or newer.** Download it from [nodejs.org](https://nodejs.org).
2. **Cloudflare.** Sign up at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
   Then go to Workers & Pages > Plans and choose **Workers Paid**.
3. **Anthropic API key.** At [console.anthropic.com](https://console.anthropic.com),
   add credits under Billing (turn on auto-reload so scoring never stops),
   then make a key under API Keys. Copy it somewhere safe for a minute.
4. **Telegram bot.** In Telegram, message [@BotFather](https://t.me/BotFather),
   send `/newbot`, and pick a name. It replies with a token like
   `123456:ABC...`. Copy it.

## 2. Make it yours

Edit the files in `profile/`. They hold a made-up sample person, Casey Lin.
The fastest way is to paste `SETUP_PROMPT.md` into Claude or ChatGPT, which
interviews you (or reads your resume) and writes these files for you.

| File | What it holds |
| --- | --- |
| `profile/targeting.yaml` | the jobs you want, pay, location, alert hours |
| `profile/resume.md` | your current resume |
| `profile/resume_frame.yaml` | name, contact, job titles and dates, skills: the fixed parts of every tailored resume |
| `profile/fact_bank.md` | every claim a tailored resume may use |
| `config/companies.json` | the employers to watch (128 to start; see `config/README.md`) |

## 3. Run setup

In a terminal, in this folder:

```bash
npm install
npm run setup
```

Setup signs you in to Cloudflare (a browser window opens), creates the
database, deploys Atlas, asks for your two keys, and links your Telegram chat
(it asks you to send your bot a message). If anything stops it, fix the
problem and run `npm run setup` again: finished steps are skipped.

When it's done, send `/help` to your bot, then `/demo` to see a scored job.
Real alerts start with jobs posted after Atlas starts watching.

## Changing things later

- Edit anything in `profile/` or `config/`, then run `npm run deploy`.
- Settings like the daily scoring cap and the model are in `[vars]` in `wrangler.toml`.
- To see what's happening, send `/status` to your bot.
