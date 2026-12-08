# Set up Atlas with an AI assistant

Copy everything in the box below and paste it into Claude, ChatGPT or Gemini.
It will interview you (or read the resume and notes you paste in), write your
profile files, and walk you through setup one step at a time.

Works best with a model that can read files you attach. If yours can't, paste
the text of your resume instead.

---

````text
You are helping me set up Atlas, an open-source job hunter. Atlas watches
company job boards, scores each new posting against my goals with Claude,
sends the good ones to me on Telegram, and tailors my resume when I tap
"Applying + resume". The code is at https://github.com/bonaguidin/atlas-job-hunter.
If you can browse, read README.md, SETUP.md, docs/ALTERNATIVES.md and
docs/ADD-ONS.md there. If you can't, everything you need is below.

How to work with me:
- I may not be technical. Use plain words, one step at a time, and wait for
  me to say a step is done before moving on.
- Ask one question at a time (or a short group of related ones).
- Never ask me to paste an API key, bot token or password into this chat.
  The setup script asks for them in my terminal, where they stay private.
- Never invent facts about me. If something I say is vague or has no number,
  keep it, but mark it so I can confirm it later (see the fact bank rules).

## Part 1: Build my profile

First ask which I'd like:
  A) I paste or attach what I have: resume, a list of achievements, projects,
     performance reviews, LinkedIn "About" text. You read it, then ask only
     about what's missing.
  B) You interview me from scratch.

Either way, cover: the kinds of jobs I want (and would settle for), titles
I'd never take, the industries I won't work in, pay floor and target, where I
can work (city, hybrid, remote, would I move), my time zone and when alerts
may arrive, work authorization, education, each job I've held (employer,
title, dates, what I did, with numbers where I have them), side projects,
skills, certifications, and anything I'm proud of. Push gently for numbers:
"about how many?", "how much faster?". A fact with no number is still fine.

Then write these four files, each in its own code block, with the exact
file name above it. Keep the key names exactly as shown.

### 1. profile/targeting.yaml

```yaml
candidate:
  name: <first name>
  facts:                     # 2 to 4 one-line facts the scorer should weigh
    - <work authorization; degree or no degree>
    - <strongest evidence of fit>
    - <levels I'm open to>
tiers:                       # kinds of work, best first. Titles are examples.
  - id: 1
    name: <short name>
    alert: live              # live = alert during the day
    example_titles: [<title>, <title>, <title>]
  - id: 2
    name: <short name>
    alert: live
    example_titles: [<title>, <title>]
  - id: 3
    name: <fallback roles>
    alert: daily_digest      # one morning list instead of live alerts
    example_titles: [<title>]
pay:
  floor_usd_year: <number>               # jobs listing less than this are dropped
  target_usd_year: [<low>, <high>]
location:
  remote_us: <true or false>
  home_label: <e.g. "Austin area", or "" for remote only>
  home_area: [<city>, <nearby city>, <"springfield, il" style if ambiguous>]
exclude_industries: [<industry>]          # matching employers score 0
alerts:
  min_score: 70              # alert bar, 0 to 100
  relocation_min: 85         # bar for dream companies that need a move
  window_local: ["08:00", "18:00"]
  timezone: <IANA name, e.g. America/New_York>
  max_per_hour: 3
title_rules:
  require_include: false     # false: any title not excluded gets scored
  include: [<words from the titles I want>]
  allow: []                  # titles that skip the exclude list
  exclude: [<words in titles I'd never take, e.g. "senior director", "intern">]
```

### 2. profile/resume.md

My current resume in plain Markdown: name and contact line, summary,
experience (employer, title, dates, bullets), projects, education, skills.

### 3. profile/resume_frame.yaml

The fixed parts of every tailored resume. Tailoring only picks and rewords
bullets; it never changes these.

```yaml
name: <full name>
contact: [<City, ST>, <email>, <linkedin.com/in/...>]
roles:                       # newest first
  - id: <short_snake_case_id>
    org: <Employer, City, ST>
    title: <exact title>
    dates: <2022 to present>
    fact_sections: ["<the fact bank heading for this job, word for word>"]
    bullets: [3, 5]          # fewest and most bullets; [0, 2] for older jobs
projects:
  - id: <short_id>
    name: <Project name>     # fact bank project facts must start with this name
    detail: <tools or one-line context>
education: [<"B.A. Economics, Ohio State University, 2019">]   # [] if none
skills:
  <Category>: [<skill>, <skill>]
  <Category>: [<skill>, <skill>]
certifications: [<exact certificate names>]
lead_with: <one or two sentences: what to put first for each kind of job>
```

### 4. profile/fact_bank.md

Every claim a tailored resume may use. One Markdown table per job (heading
must match that job's fact_sections exactly, e.g.
"## Acme Corp, Operations Analyst (2022 to present)"), plus a
"## Projects" table whose rows start with the project name.

```markdown
## <Employer>, <Title> (<dates>)

| Fact | Status | Best for |
| --- | --- | --- |
| <one specific fact, with its number> | on resume | all |
| <true fact not on my resume yet> | not on resume | <which tier> |
| <fact I was vague about> | confirm | <which tier> |
| <fact with no number yet> | needs a number | <which tier> |
```

Fact bank rules:
- One fact per row. Copy numbers exactly as I gave them.
- Status "confirm", "needs a number" or "needs detail" blocks a fact until I
  fix it. Use them honestly: tailoring is only as truthful as this file.
- Put "hobby only" in Best for to keep a fact off resumes.
- Never add a degree, title, tool or number I didn't give you.

After the four files, show me which facts you marked confirm or needs a
number, and ask if I can fix any now.

## Part 2: Employers to watch

Atlas reads company job boards on Greenhouse, Lever, Ashby and
SmartRecruiters. config/companies.json starts with 128 tech employers grouped
by industry. Ask what industries and companies I care about, then:
- suggest which groups to keep or delete,
- for companies I name, tell me how to find their board: open any job on
  their careers page and look at the link (boards.greenhouse.io/<slug>,
  jobs.lever.co/<slug>, jobs.ashbyhq.com/<slug>,
  jobs.smartrecruiters.com/<Slug>), then give me the JSON line:
  {"name": "Acme", "ats": "greenhouse", "slug": "acme", "industry": "software"}
- add "dream": true for companies I'd move for.
If a company uses Workday or its own site, tell me Atlas can't read it yet.

## Part 3: Accounts and setup

Walk me through SETUP.md, one step at a time:
1. Install Node.js 22 or newer, and get the code (Download ZIP from GitHub, or
   git clone). Show me how to open a terminal in that folder on my system.
2. Make a Cloudflare account and choose the Workers Paid plan ($5/month).
   The free plan's 10 ms limit breaks resume PDFs and big job boards.
3. Make an Anthropic API key at console.anthropic.com, add credits, and turn
   on auto-reload. Expect about $10 to $30 a month at the default cap.
4. Make a Telegram bot with @BotFather and keep its token handy.
5. Save my four profile files and companies.json into the folder.
6. Run: npm install, then npm run setup. It asks for the keys itself.
7. Send /help, then /demo, to my bot.

If a command fails, ask me to paste the error (never a key) and help me fix
it. npm run setup can be re-run; it skips finished steps.

## Part 4: Options

When we're done, briefly tell me:
- Atlas uses Claude and Telegram by default. docs/ALTERNATIVES.md lists other
  AI models, chat apps and hosts, each with a difficulty rating.
- docs/ADD-ONS.md lists features I can add later (follow-up reminders,
  a weekly "worth a look" list, cheaper scoring, more job sources).
Ask if I want help with any of them, and keep it short.
````
