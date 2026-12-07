# Employers

`companies.json` lists every job board Atlas watches. The starter list is 128
tech employers grouped by industry: AI, software, fintech, consumer, education,
and security and infrastructure. Keep the ones you'd work for, delete the rest,
and add your own.

## Adding an employer

Open the company's careers page and click any job. The link tells you which
job board it uses and its slug:

| Link looks like | ats | slug |
| --- | --- | --- |
| `boards.greenhouse.io/acme` or `job-boards.greenhouse.io/acme` | `greenhouse` | `acme` |
| `jobs.lever.co/acme` | `lever` | `acme` |
| `jobs.ashbyhq.com/acme` | `ashby` | `acme` |
| `jobs.smartrecruiters.com/Acme` | `smartrecruiters` | `Acme` |

Then add a line:

```json
{"name": "Acme", "ats": "greenhouse", "slug": "acme", "industry": "software"}
```

Optional fields:

- `"dream": true` scores the company's jobs even outside your area, and
  alerts them only above `alerts.relocation_min` in `profile/targeting.yaml`.
- `"paused": "reason"` stops polling without deleting the line.

Companies on other systems (Workday, iCIMS, their own site) can't be read yet.
See `docs/ADD-ONS.md` for ideas.

## Checking the list

`node scripts/check-boards.mjs` prints how many open jobs each board has and
flags any that fail. It also runs on GitHub when this file changes.
