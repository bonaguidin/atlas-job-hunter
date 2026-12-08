# Add-ons

Atlas grew out of a personal job search, where these features were built and
used daily. They're left out of this version to keep it simple, but each one
worked, and the notes below include what was learned the hard way. Difficulty
uses the same scale as ALTERNATIVES.md: 🟢 Easy, 🟡 Medium, 🔴 Hard.

## Getting more from Atlas

### Weekly "worth a look" list 🟢
Jobs that scored just under the alert bar (say 60 to 69), sent as one list on
Monday morning. Good for spotting roles you hadn't thought of.
- Add `nearmiss_min` and `nearmiss_day` to `alerts` in `targeting.yaml`.
- A new `maybeSendNearMiss` like `maybeSendDigest` in `src/alerts.ts`: select
  scored jobs in that range since the last list, send them, save the date in `meta`.

### Application follow-ups 🟡
After you tap Applying, Atlas checks in about 10 and 21 days later, then every
2 weeks while it's active: Waiting, Ghosted, Got a call, Interview, Offer,
Rejected. One tap each. Plus `/pipeline` (everything you applied to),
`/update N` and `/applied Company | Title | link` for jobs found elsewhere.
- New tables: `applications` (status, next check-in) and an event log.
- Send check-ins after the evening recap, not as extra pings during the day.
- Replying to a check-in with text can save it as a note.

### Weekly calibration 🟡
Every Friday, a sample of scored jobs across the whole score range, each with
"Would apply" / "Wouldn't" buttons. The next sample opens with how your
answers lined up with the scores, so you can set the alert bar from data
instead of guessing.
- Pick about 8 jobs spread across score bands, mark them sent, and save the
  answers on the job row.
- Mark the week done only after the message actually sends.
- Once you have about 30 answers, a few of them make good examples to add to the scoring prompt.

### Cover letters 🟡
Never built, but the pieces are there: the fact bank, the tailoring checks,
and the PDF and Word renderers. Reuse `checkTailored`'s rule that every number
must come from a cited fact.

## Cheaper scoring

### Pre-screen with a cheaper model 🟡
Score every job with Haiku first, and send only the ones it rates 40 or more
on to Sonnet, whose score is the one that counts. This cuts the Sonnet bill
substantially.
- What the data showed (about 1,300 jobs scored by both): Haiku runs about 10
  points higher on average and agrees within 10 points only about half the
  time, so it's a poor replacement. As a filter at 40 it dropped 1 of 62 jobs
  Sonnet scored 60+, and none of the 12 at 70+.
- Ignore Haiku's excluded-industry call: it labels industries far more
  loosely than Sonnet.
- If Haiku errors, send the job to Sonnet anyway (fail open).
- Run it silently alongside Sonnet for a few days first and compare, before
  trusting it to filter.

## More job sources

### Job alert emails (LinkedIn, Indeed, Glassdoor, ZipRecruiter) 🔴
The safe way to see LinkedIn and Indeed jobs: save searches on those sites
with email alerts, and let Atlas read the emails. No scraping, no logins.
- A Google Apps Script in your Gmail forwards new alert emails to a Worker
  endpoint (`POST /ingest/email`) with a shared secret header.
- Each site's email needs its own parser, and they change their layouts.
  Keep saved sample emails as test fixtures.
- An email only lists a few jobs, so treat it as a partial listing and never
  mark jobs closed because they're missing.

### Jooble 🟡
A free job search API (key on request) that takes a keyword and a place.
- It returns only a snippet of each job description, so scores are rougher.
- Its job links were blocked by bot protection on desktop browsers. A
  "Find on employer site" button (a web search for the title and company)
  fixed it.
- Some results come from reposting sites that charge to apply. Keep a
  `blocked_sites` list and drop those.

### Remote job boards (Himalayas, Remote OK, Remotive) 🟡
Free APIs listing remote jobs from thousands of employers.
- They're a firehose. Require a target title keyword for these, or they
  crowd out the employers you actually picked and use up the scoring cap.
- Score employer-board jobs before board jobs.
- Their location text names every country. Count a job as US remote only when
  it names the US or a US state, or says plainly "anywhere".
- Several ask that you credit them ("via Remote OK"). Check each one's terms.

### Workday and big company career sites 🔴
Many large employers use Workday. Its job API works from a home computer, but
blocks Cloudflare Workers (and GitHub Actions runners) with 429 and 403
errors. Microsoft and Apple have their own career APIs, which also rate-limit
cloud servers.
- If you add any of these, poll them hourly at most, back off sharply on
  errors, and read only the newest pages.
- A reliable route is a small script on your own computer that reads them and
  posts new jobs to the Worker.
