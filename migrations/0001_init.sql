-- Per-company polling state. A company with no row has never been polled,
-- so its first successful poll seeds existing jobs without alerting.
CREATE TABLE company_state (
  company_key     TEXT PRIMARY KEY,          -- "<ats>:<slug>"
  seeded_at       TEXT,
  last_polled_at  TEXT,
  last_ok_at      TEXT,
  fail_count      INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT
);

CREATE TABLE jobs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  job_key         TEXT NOT NULL UNIQUE,      -- "<ats>:<slug>:<ats job id>"
  company_key     TEXT NOT NULL,
  company_name    TEXT NOT NULL,
  title           TEXT NOT NULL,
  location        TEXT,
  remote          INTEGER NOT NULL DEFAULT 0,
  url             TEXT NOT NULL,
  description     TEXT,
  pay_min         INTEGER,                   -- USD per year
  pay_max         INTEGER,
  source_posted_at TEXT,                     -- what the ATS claims, if anything
  first_seen_at   TEXT NOT NULL,             -- our clock: the one that matters
  last_seen_at    TEXT NOT NULL,
  closed_at       TEXT,
  seeded          INTEGER NOT NULL DEFAULT 0,-- existed before we started watching
  repost_of       INTEGER,                   -- earlier job id with same company and title
  rule_status     TEXT NOT NULL DEFAULT 'pending', -- pending | pass | fail
  rule_reason     TEXT,
  needs_relocation INTEGER NOT NULL DEFAULT 0,
  score           INTEGER,
  tier            INTEGER,
  score_reason    TEXT,
  score_error     TEXT,
  score_attempts  INTEGER NOT NULL DEFAULT 0,
  scored_at       TEXT,
  alert_status    TEXT NOT NULL DEFAULT 'none', -- none | queued | sent | digest | digest_sent | expired | demo
  alerted_at      TEXT,
  telegram_message_id INTEGER,
  decision        TEXT,                      -- apply | skip | not_for_me
  decided_at      TEXT,
  degree_required INTEGER NOT NULL DEFAULT 0,-- the posting requires a degree with no alternative
  duties_fit      INTEGER,                   -- 0 to 10, from the scorer's breakdown
  years_required  INTEGER,
  level_fit       TEXT,                      -- at_or_below | stretch | well_beyond
  -- Resume tailoring, started from the Applying button. queued -> working ->
  -- done (or failed after 3 tries). The cron run picks up queued jobs, so a
  -- button press never waits on the model.
  tailor_status   TEXT,
  tailor_requested_at TEXT,
  tailor_started_at TEXT,
  tailor_attempts INTEGER NOT NULL DEFAULT 0,
  tailor_error    TEXT
);

CREATE INDEX jobs_company ON jobs(company_key, closed_at);
CREATE INDEX jobs_rule ON jobs(rule_status, score);
CREATE INDEX jobs_alert ON jobs(alert_status, score);
CREATE INDEX jobs_title ON jobs(company_key, title);
CREATE INDEX jobs_title_nocase ON jobs(title COLLATE NOCASE);

-- Small key/value store: last run, last digest and recap dates, Claude health.
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Every tailored version sent, so you can reuse it later.
CREATE TABLE tailored_resumes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id      INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  model       TEXT,
  content     TEXT NOT NULL,   -- the checked JSON the files were built from
  problems    TEXT,            -- check failures left after the retry, if any
  font_size   REAL,
  pages       INTEGER
);
CREATE INDEX tailored_job ON tailored_resumes(job_id);
