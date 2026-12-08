# CLAUDE.md

Atlas Job Hunter: a Cloudflare Worker (TypeScript) with a D1 database that
polls company job boards, scores new postings with Claude, and sends the good
ones to the user on Telegram.

## Layout

- `src/index.ts`: entry. `scheduled` runs every minute (`runOnce`: each step
  isolated, errors saved to `last_run.errors`); `fetch` serves `/telegram`
  (webhook, secret header checked) and `/health`.
- `src/poll.ts` + `src/sources/*`: one reader per job board type (Greenhouse,
  Lever, Ashby, SmartRecruiters). Seeding, dedupe, reposts, backoff.
- `src/rules.ts`: free title, pay, industry and location filters before any Claude call.
- `src/score.ts`: Claude scoring, pay adjustment, excluded-industry zero, routing.
- `src/alerts.ts`, `recap.ts`: live alerts, the morning digest, the evening recap.
- `src/tailor.ts`, `tailor-run.ts`, `resume-doc.ts`, `render-pdf.ts`, `render-docx.ts`:
  resume tailoring from the Applying button. Claude picks and rewords facts;
  `checkTailored` rejects any line whose numbers or facts don't trace to the
  fact bank. Don't loosen those checks.
- `src/claude-health.ts`: warns on Telegram when Claude credits or the key fail.
- `src/help.ts`, `telegram.ts`, `demo.ts`.
- `profile/targeting.yaml`, `resume.md`, `resume_frame.yaml`, `fact_bank.md`:
  the user's goals, resume, the fixed parts of a tailored resume, and every
  claim tailoring may use.
  Compiled into `src/generated/` by `scripts/build-config.mjs` (runs before
  test, typecheck and deploy; the folder is git-ignored).
- `config/companies.json`: every employer board. `paused: "<reason>"` stops polling.
- `migrations/`: D1 schema.

## Commands

```bash
npm install
npm run setup       # first-time setup: database, deploy, keys, Telegram (see SETUP.md)
npm test            # vitest; builds config first. In-memory SQLite stands in for D1.
npm run typecheck
npm run dev         # local Worker; curl "http://localhost:8787/__scheduled"
```

## Testing notes

- Tests use a frozen copy of the sample profile (`test/fixtures/profile/`),
  so editing `profile/` never breaks them.
- Parsers are tested against saved responses in `test/fixtures/`. Add one when
  adding a source.
- Pipeline tests (`test/pipeline.test.ts`) call `pollBatch`, `scorePending`
  and `dispatchAlerts` directly with a fake fetch and fake scorers.

## Conventions

- Never commit secrets. They are set with `npx wrangler secret put`.
- Settings a user might tune go in `profile/targeting.yaml` or `[vars]` in
  `wrangler.toml`, with a comment saying what they do.
- Migrations only add once they have shipped; never edit one a user may have applied.
- New Telegram commands go in `COMMANDS` in `src/help.ts` so `/help` and the
  Telegram menu stay in sync.

## Docs

- `SETUP.md`: accounts, costs and `npm run setup`, for people.
- `SETUP_PROMPT.md`: a prompt people paste into Claude, ChatGPT or Gemini. It
  spells out the profile file formats, so update it when they change.
- `docs/ALTERNATIVES.md`: other models, chat apps, hosts and sources, with difficulty.
- `docs/ADD-ONS.md`: features left out of this version, with lessons learned.
