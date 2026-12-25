# job-radar

[![CI](https://github.com/jkalden/job-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/jkalden/job-radar/actions/workflows/ci.yml)

A personal job radar for AI automation roles. It collects new postings every two hours,
removes duplicates across sources, filters them with fixed rules, scores every
remaining candidate with a small model → larger model chain against my profile,
reports new matches to Telegram within hours plus a morning digest, and tracks the market over time (new postings
per week, how long they stay online, which skills are in demand).

Built with [n8n](https://n8n.io) and Postgres, running locally in Docker Compose.

> **Status:** in daily use since 2026-12-07 with Arbeitnow, Jobicy, company feeds, the job alert mails of LinkedIn, StepStone and the Bundesagentur, and the list of an agent search; Himalayas since 2026-12-23.

## How it fits together

```mermaid
flowchart TD
  T[Schedule, caught up after the PC was off] --> A[APIs: Arbeitnow, Jobicy, Himalayas]
  T --> W[Employer watchlist: ATS feeds and career pages]
  T --> G[Gmail API, read-only: alert mails under one label]
  A & W & G --> N[Normalize, clean URLs, posting key for duplicates]
  S[List of the agent search, picked up hourly: npm run agent:import] --> N
  N --> P[(Postgres: jobs, sources, runs)]
  P --> E[Local embeddings and skills, ONNX in Docker]
  P --> R[Fixed rules: scope, location, contract, salary]
  G -. postings without text .-> L[Claude web search: same posting on the employer's site]
  L --> P
  R --> H[Claude Haiku, Sonnet when invalid or uncertain]
  H --> C[Treffer / Prüffall / Ausschluss, decided in code]
  C --> I[Instant report on Telegram: Treffer and Prüffälle]
  C --> D[Morning digest on Telegram: everything not yet reported]
  C --> J[Local job list with application status]
  C --> B[Claude Sonnet: cover letter draft for a Treffer, facts checked against the CV]
  B --> J
  P --> M[Weekly market report on Telegram]
  F[Any failed workflow] --> X[Error message on Telegram]
```

Every model call is stored with model, tokens and cost; a monthly budget stops
scoring before it is exceeded and the digest says so.

## Daily run

A round runs every two hours from 07 to 21 (07, 09, … 21, Europe/Berlin); ":20" below means minute 20 of each round.

| Time | Workflow | What it does |
|---|---|---|
| every round, :00–:14 | `01`, `05`, `12`, `08` | Fetch Arbeitnow, Jobicy and the ATS feeds of the employers on the watchlist (Workable at most once a day); read new job alert mails under one Gmail label, read-only |
| 07:12 | `07 Fetch Himalayas` | Search Himalayas for the keywords in `config/scope.json` (`himalayas_search`), jobs open in Germany, newest 60 per keyword |
| 07:16 | `10 Fetch Career Pages` | Fetch the career pages of the other employers on the watchlist, once a day |
| every round, :20 and :46 | `04 Process New Jobs` | Fixed rules, embeddings, skills and the posting key for new jobs; deletes expired postings where a source's terms require it |
| every round, :30 and :50 | `09 Score Jobs` | Claude Haiku reads each job that passed the rules (Sonnet when the answer is unusable or uncertain), within a monthly budget; the radar then sorts it into Treffer, Prüffall or Ausschluss. Then it drafts a cover letter for new Treffer (see "Application drafts") |
| every round, :40 | `13 Find Alert Postings` | Alert postings without text that the title alone rates fit 4 or more: Claude with web search looks for the same posting on the employer's own site or ATS (at most 40 a day and 12 USD a month of the budget, so scoring keeps the rest); a found page with the same title adds its text to the job, which is then checked and scored again |
| hourly from 07 to 22 | `03 Morning Digest`, instant report | A short Telegram message as soon as there are new Treffer or Prüffälle, each with the age of its first signal (arrival of the alert mail, the publication day the agent search's list gives, marked "ca." as only the day is known, else first seen in a feed or import) and "bewerben bis" (first signal + 24 hours; when that has passed, the message says so instead of a past time); no new ones, no message. A posting the agent search's list dates more than 7 days back waits for the digest. New means scored since the last morning digest, so switching it on sends no backlog. "Anzeige öffnen" and the first load of a newly watched company wait for the digest. Each posting is reported once, here or in the digest; after a failed delivery it counts as not reported and comes an hour later |
| from 08:00, hourly until sent | `03 Morning Digest` | One Telegram message a day with everything not yet reported: each new Treffer with company, title, link, one sentence on the fit, which of the candidate's projects proves the main requirement and the main gap; then the Prüffälle with their open question; then the state of every source, and on the day before and the day of its weekly expiry a reminder to reconnect Gmail |
| 07:55 | `15 Recheck Postings` | Fetches the own page of every Treffer and Prüffall from an employer site or ATS (last 30 days) once more; a 404, a redirect away from the posting or "archiviert" marks it closed, so the digest never reports it. Never LinkedIn, StepStone or the Bundesagentur |
| Mondays | `06 Weekly Report` | Market statistics, the reporting speed of the week (share of postings first reported within 3, 12 and 24 hours of their first signal, split by alert mails, feeds and the agent search, and the time from first signal to "beworben", which a later status no longer changes: `jobs.applied_at`), what the market scope dropped (count by reason, 20 titles), and the last `npm run measure` |
| Sundays | `11 Find Employers` | Claude with web search looks for the job pages of companies known only by name (up to 20 a week, including the companies of promising alert postings) and for employers that post matching jobs on their own site; every page is checked (robots.txt, readable list) before it joins the watchlist |
| on request | `14 Jobs Page` | http://localhost:5678/webhook/stellen: every posting a model scored in the last 30 days as one page, with its application deadline and an application status to set per posting (beworben, Gespräch, Angebot, Absage, kein Interesse) and the candidate's own verdict "relevant: ja/nein" for the weekly precision; with the age since the first signal (hover: mail arrival, first fetch, publication day from the agent search's list or agent import); filterable by result, source, status, text, "still open" (online, deadline not passed) and "younger than 24 h", sorted by date or by fit (`?sort=fit` opens the best fits first); postings with a status stay on it after 30 days. Built from the database on each request, reachable only from this computer (n8n listens on 127.0.0.1). The status goes to `POST /webhook/stellen/status` and is written to every stored variant of the posting. n8n serves the page in a sandbox without an origin of its own, so the browser sends `Origin: null`, as any sandboxed frame does; the webhook therefore only saves when the request carries a random secret (`app_settings` key `status_token`) that is built into the page. The page itself may only be read across origins by `http://localhost:5678` and `http://127.0.0.1:5678`, so no other site can read the list or the secret. A posting with a cover letter draft links to its page, `/webhook/stellen/entwurf?job=<id>` |

Every step catches up after the computer was off: when n8n starts, each fetch whose last success is older than its cycle (two hours; career pages: not yet today) runs at once, from 07:00 on; `04` and `09` after 5 and 10 minutes, the lookup after 20, `04` and `09` again after 28 and 32 minutes for the postings it found, the recheck after 36 and the digest or instant report after 40; the hourly check holds back until then. After a longer pause the alert mails are read as far back as needed (at least 7, at most 60 days) and Arbeitnow up to 20 pages. Arbeitnow reads 2 pages when its last round was at most 3 hours ago and 6 after a longer gap, so also in the 07:00 round. An error is reported on Telegram once a day per workflow and message, not in every round. On the PC the Windows task "Job-Radar wake" starts this morning run from sleep (`scripts/wake-radar.ps1`): it wakes the PC at 06:55, restarts n8n if the PC slept since n8n started (n8n's timers stand still during sleep), runs `npm run measure` on Mondays and keeps the PC awake until the digest is sent, at most 95 minutes. The same task runs after every wake-up from sleep during the day, so a round after a nap starts on time; it then waits for the catch-up round. The task "Job-Radar agent pickup" imports new lists of the agent search hourly at minute 50 (see "Agent search").

Every scored job gets one of these results (`src/lib/classify.js`); below the threshold without any of them it is "unter der Schwelle":

- **Treffer:** fit at the threshold or above, nothing decisive open. Hints such as "Bewerbungsfrist 18.01." (an application deadline at most 7 days ahead, always the first hint), "Gehaltsangebot klären" (a salary range across the minimum), "Starttermin klären" ("ab sofort") or "befristet" (fit −1) stay with it.
- **Prüffall:** fit at the threshold or above, but something decisive is open: a fixed office rhythm longer than a month, "hybrid" or "mobiles Arbeiten" without its extent, a region such as "Remote EMEA" or a place the lists do not know, an unusual contract (project contract, temporary agency work). The digest lists these separately, with the question. A text silent on remote work counts as fully remote when the source's own data says remote (JSON-LD `TELECOMMUTE`, an ATS or board flag); a posting that names no contract type gets the hint "Vertragsart nicht genannt".
- **Anzeige öffnen:** below the threshold, but either an alert posting known only by its title, whose title names the kind of work (AI, automation, LLM, agents, workflows, ops, data), or a posting the agent search rates 6 or more: never dropped, the digest lists it in its own section to open by hand.
- **Ausschluss:** a must-have is clearly broken: on-site, fixed office days every week or every month, home office only on some days or by arrangement ("tageweise", "nach Absprache", "Homeoffice möglich" without a share, "hybrid") unless full remote is offered somewhere, a required language besides German and English, residence only abroad, part-time only, freelance, internship or apprenticeship, a stated maximum salary below the minimum (monthly figures ×12, hourly ×1,700, other currencies at the day's ECB rate, part-time figures scaled to full-time), a binding start before the earliest possible date, an application deadline already passed on the scoring day, training or client work as the core of the role.

The model writes an application deadline day first, as the posting does ("15.01.2027", or "31.03." without a year); the radar reads a date without a year as its next occurrence from the publication day. "Laufend" or "bis die Stelle besetzt ist" is no deadline. schema.org `validThrough` on career pages is not used: where employers set it, it was 90 to 261 days after publication and never matched a deadline in the text. The digest skips a posting whose deadline passed after it was scored.

The model reports what the posting says (office rhythm, residence, start date, the salary as written); the radar draws the conclusions, so they are the same for every model and can be tested offline (`eval/cases.json`). Anything the posting does not state never excludes; it shows up as an open point ("Gehalt unbekannt"). The same posting found again on another portal or under a title variant ("AI Engineer (m/w/d) – remote" / "AI Engineer") is never recommended twice; "Senior Automation Engineer" and "Automation Engineer" stay apart. "No new jobs" is only said when every source ran; a failed source, a failing company feed, unscored jobs or an exhausted budget are named in the message.

## Stack

| Part | Choice |
|---|---|
| Orchestration | n8n 2.x, Code nodes in a separate task runner container |
| Storage | Postgres 17 with pgvector, plain SQL migrations (dbmate) |
| Embeddings | multilingual-e5-small via onnxruntime in a local container: no API, no cost, no data leaves the machine |
| Scoring | Claude Haiku, escalating to Claude Sonnet when the answer is invalid or uncertain |
| Notifications | Telegram |
| Code node logic | Plain `.js` files in this repository, unit-tested with `node:test` |

## Quick start

Requirements: Docker Desktop, Node.js 22+, Git.

```sh
npm run init-env        # creates .env with random secrets (never committed)
npm run model:download  # embedding model, ~470 MB, pinned revision, SHA-256 checked
docker compose up -d    # starts Postgres, n8n, the task runner and the embedder
docker compose run --rm dbmate up   # applies the migrations
```

Optional, on Windows: wake the PC for the morning run. It has to sleep, not be
shut down, with the user signed in.

```powershell
.\scripts\wake-radar.ps1 -Install     # 06:55 and after every wake-up; agent pickup hourly at :50; -Uninstall removes both
```

n8n is then available at <http://localhost:5678>. All ports bind to `127.0.0.1` only.

## Repository layout

| Path | Content |
|---|---|
| `src/lib/` | Pure functions: normalizing, URL cleaning, duplicate keys, market scope, rules, Telegram formatting |
| `src/nodes/` | One small entry per n8n Code node; the only files that use n8n globals |
| `dist/` | Built Code node code (`npm run build`, not committed) |
| `config/` | Market scope, skill dictionary, criteria and search profile; mounted read-only into n8n at `/config`. `criteria.json`, `profile.json` and the folder `application/` (CV, letters, letterhead) are personal and stay local; the repo has `*.example.json` and `application.example/` |
| `embedder/` | The local embedding service (Python, onnxruntime), reachable only inside Docker |
| `db/migrations/` | Schema as plain SQL (dbmate): `docker compose run --rm dbmate up` |
| `db/queries/` | The SQL of the Postgres nodes, one file per query; `npm run build` puts it into the workflows |
| `workflows/` | The n8n workflows as JSON, the source of truth for what runs |
| `scripts/` | Build, workflow import/export, the morning wake-up, publish-safety scan, label sampling, eval, comparison with an agent search |
| `eval/` | Invented test postings with expected outcomes for `npm run eval` |
| `test/` | `node:test` unit tests; `test/fixtures/` holds invented data only |
| `deploy/` | The move to a Linux server: step-by-step guide (`server-move.md`) and systemd timers for the agent pickup and the nightly backup |
| `docker-compose.server.yml` | Server settings on top of `docker-compose.yml`: memory limits, execution data pruning, no Postgres port, log rotation |

Code nodes cannot import files, so `npm run build` bundles each entry with its
imports into one script, written in plain ASCII so copy and paste cannot mangle
umlauts, and puts it into the matching Code node in `workflows/` (the first line
of the node's code names its source). The Postgres nodes get their query from
`db/queries/` the same way, without the comment lines. `npm run check` fails when
a workflow holds outdated code or SQL, or a query that is not linked to a file. A test runs the built code in a sandbox that offers only what n8n's
task runner provides (no `URL`, no `require`).

```sh
npm run build                 # bundle Code node code into dist/ and workflows/
npm run import-workflows      # import workflows/ into the running n8n, publish the active ones
npm run export-workflows      # export the project workflows from n8n back into workflows/
npm run rules:recheck         # apply changed criteria to jobs only the rules have judged (-- --apply writes)
npm run reclassify            # apply changed Treffer/Prüffall/Ausschluss rules to model-scored jobs, from the stored answer (-- --apply writes)
npm run eval                  # invented postings through market scope, rules and result classes, table of deviations
npm run compare:agent -- private/agent-search/<list>   # does the radar know every job an agent search found?
npm run agent:import -- private/agent-search/<list>.csv   # the same report, then the list's postings go into the radar (see "Agent search")
npm run agent:import          # every new or changed list in data/private/agent-search/ (hourly by the Windows task, on the server by a systemd timer)
npm run backup                # both databases into backups/<UTC time>/ with a fingerprint (-- --keep 14 deletes older sets)
npm run restore               # newest set (or -- backups/<set>) into an empty Postgres, checked against the fingerprint
npm run measure               # weekly: reporting speed of last week (same numbers as the weekly report), goldset recall, recall against data/private/agent_ref.csv (only postings also in agent_offen.csv), precision with the share of marks by agent list, by hand and open; history in measurement_history (needs the radar). Recall counts only postings from the radar's own sources, never those it has from agent:import
npm run relevance -- prefill  # mark Treffer/Prüffälle from the agent list (posting number, else company + title similarity >= 0.85); export the rest to data/private/zu_bewerten_<date>.csv
npm run relevance -- import <file.csv>   # take the "relevant" column back as marks by hand; those are never overwritten by the agent list
```

Workflows are stored without local ids: credentials and the error workflow are
referenced by name and resolved on import, so the files work on another n8n
instance once credentials with the same names exist. The raw n8n export also
contains the owner's name and e-mail, version ids and timestamps; the export
script drops them before anything reaches the repository.

## Backup, restore and the server

`npm run backup` dumps both databases (radar and n8n, `pg_dump -Fc`) into one
folder `backups/<UTC time>/` together with `fingerprint.json`: the exact row
count of every table, extensions, own functions, table grants per role and the
roles. The folder gets its name only after the last dump, so a broken backup
never looks complete. `--keep N` then deletes all but the newest N sets and
leaves every other file in `backups/` alone.

`npm run restore` restores the newest set, or the one named, into an empty
Postgres and compares the result with the fingerprint; a difference ends with
exit code 1. It refuses a database that already has tables, before changing
anything, so it cannot overwrite a running radar. An empty instance is a new
Postgres volume started with the same `.env`: `db/init` creates the roles and
both databases, the dump brings extensions (pgvector), owners, grants and the
migration state. Start only Postgres before the restore, not n8n. The same
`N8N_ENCRYPTION_KEY` is needed for n8n to read its credentials.

```sh
docker compose up -d postgres
npm run restore -- backups/<set>
docker compose up -d
```

Both commands take `--container <name>` to work on a named Postgres container
instead of the Compose service (used for a trial restore next to the running radar).

The radar is meant to move to a small Linux server; `deploy/server-move.md`
walks through it: hardening, Docker, Tailscale, the trial run, the switch-over,
the way back, and the rule that two radars never run at the same time. On the
server `.env` sets `COMPOSE_FILE=docker-compose.yml:docker-compose.server.yml`.
There, the agent search runs on a laptop; `scripts/agent-push.ps1` copies its new
lists to the server's pickup folder with `scp` and needs nothing else from this
repository (`.\agent-push.ps1 -Folder <lists>`, server name in `RADAR_SSH_HOST`,
`-SelfTest` checks it).

## Agent search

A separate agent search (Claude with web search, outside this repository) finds
postings the radar does not reach. Its scheduled run (Monday, Wednesday and
Friday, done around 10:15) saves its list as
`data/private/agent-search/<YYYY-MM-DD>.csv`, or as
`data/private/agent-search_<YYYY-MM-DD>.csv` when it cannot use the folder. The
radar picks it up itself: the Windows task "Job-Radar agent pickup" runs

```sh
npm run agent:import
```

hourly at minute 50 from 06:50 to 20:50 (a start missed in sleep runs after the
wake-up). A list from 10:15 is stored at 10:50, scored in the 11:00 round and
reported at 12:00. Every list that is new or changed since its last successful
import is taken, oldest day first; `data/private/agent-search-imported.json`
holds the hash of each imported file and is written only after the import
succeeded, so an abort imports the list again, which changes nothing. Each
import writes a row in `runs` (source `agent`); a failed one shows in the
morning digest like a failed source and is tried again in the next hour.
Without a new list the call ends at once, without touching the database. The
log is `data/private/agent-pickup.log`. A single list can still be imported by
hand:

```sh
npm run agent:import -- private/agent-search/2026-12-20.csv
```

The list is a UTF-8 CSV file with a header line, inside `private/` or `data/private/`:

```csv
titel;firma;ort;url;quelle;veroeffentlicht;passung
AI Engineer (m/w/d);Musterwerk GmbH;100 % remote;https://musterwerk.example/jobs/1;Karriereseite;2026-12-19;8
```

| Column | Content |
|---|---|
| `titel`, `firma`, `url` | Required; a row without one of them is left out. Title and company as the posting writes them, the link to the posting itself, the employer's own where there is one |
| `ort`, `quelle` | Place or remote statement; where the agent found it (only for the reader) |
| `veroeffentlicht` | Optional: publication day, `2026-12-19` or `19.12.2026`. A day before the import is the posting's first signal (from 00:00, marked as approximate) for "Signal vor X h", "bewerben bis" and the reporting speed; a later list never moves it later, a day in the future is ignored. Older than 7 days: digest only, no instant report. Stored as `job_sources.published_on`; the posting's date (`posted_at`) is the earlier one of this day and the employer page's own |
| `passung` | Optional: the agent's rating from 0 to 10; a decimal comma is fine |

A cell that holds a semicolon goes in double quotes. The command needs the running
radar. It writes the comparison report (`<list>.report.md`) first, then stores:

- **Employer's link** (own site or a known applicant tracking system): the page
  is read once, over https and where robots.txt allows it, for the posting's
  text. This is an allow list: a host that is neither a known system nor carries
  the company's name is not requested. Redirects are checked the same way.
- **Any other link** (LinkedIn, StepStone, Bundesagentur, any job board): never
  requested. The posting goes on like one from an alert mail: scored by its
  title, then looked up at the employer by workflow `13`.
- **Rating 6 or more:** the result is at least "Anzeige öffnen", with the rating as
  a hint. Exclusions still win. Postings the radar first saw more than 14 days
  ago are not reported, whatever the rating.
- **Employers** whose link points to a known applicant tracking system or to their
  own site join the watchlist (origin `agent`), so the radar reads their next postings
  itself. Feed and robots.txt are checked first; an own page counts only when it
  lists the posting. Never a job board. The import names every employer it left out.
- **Known postings** are joined with the radar's own job, also under another
  wording, so nothing is reported twice. The same list again changes nothing and
  requests nothing. A posting that is closed is not reported.

The postings skip the market scope filter and stay out of the market statistics.
The next round checks and scores them; Treffer and Prüffälle come with the instant report.

## Application drafts

For a new Treffer, `09 Score Jobs` lets Claude Sonnet draft a cover letter and the
answer to "Why this job?". It is a draft: the radar never sends anything and fills in no form.

It starts as soon as the private folder `config/application/` (gitignored) holds
your documents; `config/application.example/` shows each file with invented data:

| File | Content |
|---|---|
| `cv.txt` | The CV as plain text (UTF-8, at least 200 characters). The only source of facts. Leave out name, address and date of birth: the letterhead has its own file |
| `letter-1.txt` to `letter-3.txt` | One to three of your own letters, the body only. They set tone and structure, never facts |
| `sender.json` | Letterhead: `name`, `street`, `city`, `phone`, `email`, `links`, and your wish `salary_eur_per_year` as a plain number (`60000`, not `60.000`). Read only by the draft page, never sent to the model |

**The CV, the letters and the posting go to the Claude API with every draft.** Without
`cv.txt` or without a letter no draft is written; to stop them, rename `cv.txt`.

- **Which postings:** Treffer with a fit of 7 or more and the posting's text, scored in the
  last 48 hours, still open, without an application status and without suspected
  prompt injection. One draft per posting, whatever its variants; at most 6 a day.
  An unusable answer is tried again, three times in all.
- **Cost:** about 0.05 to 0.07 USD per draft, inside the monthly budget and booked on its own
  (`api_costs`, purpose `application_draft`); the weekly report names number and cost.
  Model, minimum fit and daily limit are in `config/models.json` under `drafts`.
- **Facts:** the model has to quote the words of the CV behind each statement about
  you. Code checks the quotes: a quote that is not literally in the CV, or a
  number, qualification or known tool the quote does not back, marks the sentence.
  Marked sentences stay in the letter; you decide.
- **The letter** opens with a task from the posting and names two or three projects, each
  with a figure from the CV. It states the most important requirement the CV does not
  prove, together with what the candidate has instead. The page shows which gap was
  chosen, the other gaps, and what only the candidate can decide, such as travel. Code
  checks the opening, the figures, whether a gap is named and whether a missing degree
  stands without the one the candidate has; the page lists what fails.
- **Greeting:** the contact the posting names; else "Hallo … -Team" where the posting says "du",
  "Sehr geehrte Damen und Herren" where it says "Sie" or neither, "Dear … team" in English.
- **Salary and start:** the page fills in the salary as a yearly and a monthly figure (a twelfth);
  without it `[Gehaltsvorstellung]` stays. The earliest start comes from
  `criteria.json` and stands in the letter when the posting wants somebody sooner.
- **Language:** the posting's, German or English.
- **The posting is data:** it stands in a delimited block of the user message, and the answer must
  fit a schema. If the model sees text aimed at an AI, no draft is kept.
- **The page** shows the letter as an A4 sheet to edit in place, the marked sentences, the
  placeholders, the form answers to copy and "Als beworben markieren" (the job list's own status
  path). "Drucken / als PDF speichern" prints only the sheet. Edits are not stored: they last
  while the page is open.
- **Links:** instant report, morning digest and job list link to the page. The link
  points to `127.0.0.1:5678`, so it opens on the computer that runs the radar or
  through the SSH tunnel to the server, not on a phone.

## Keeping the repository safe to publish

Real job postings and real mails never enter this repository, only invented test data.
Every commit is scanned first:

```sh
git config core.hooksPath .githooks   # once per clone: enables the pre-commit hook
npm run scan                          # scan everything, on demand
npm test                              # unit tests, including the scanner's own; with Docker also SQL rules in a throwaway Postgres
```

The scan combines [gitleaks](https://github.com/gitleaks/gitleaks) with project-specific
checks: secrets, e-mail addresses, local user paths, a private denylist, and n8n workflow
exports that still contain pinned data, owner details or literal credentials.

## Data sources and attribution

Only sources whose terms permit automated access are used; job alert mails are
read with a read-only mailbox scope. Every posting in a Telegram message names its
source and links to the listing on that source. No job data is stored in this
repository.

| Source | Access | Terms followed |
|---|---|---|
| [Arbeitnow](https://www.arbeitnow.com) | Job Board API, every two hours from 07 to 21: newest 2 pages, 6 in the morning | Link back to Arbeitnow |
| [Jobicy](https://jobicy.com) | Jobs API every two hours from 07 to 21 at minute 07, its batch status endpoint once a day | Credit Jobicy with a link to the listing; at most hourly, never at minute 00 |
| Employer watchlist | Public job board interfaces (Personio XML, Greenhouse, Ashby, Recruitee, softgarden, Teamtailor RSS, d.vinci, Workable, Lever) or the career page itself, including a company's public JOIN or Breezy page (schema.org JobPosting, else the page text). Interfaces every two hours from 07 to 21, Workable and career pages once a day | robots.txt checked per host before a company joins the watchlist; sites that keep AI crawlers out are skipped, and so is a host whose robots.txt cannot be read; Lever only through its API, pages under `jobs.lever.co` are linked but never fetched (their robots.txt keeps AI crawlers out); a posting counts as closed only after two complete list fetches in a row, about a day apart, without it, never because of its detail page |
| LinkedIn, StepStone, Bundesagentur (alert mails) | Gmail API with the read-only scope `gmail.readonly`, only mails under the label `Job-Radar`; every mail is read once (ids kept in Postgres, the mailbox is never changed) | No page of LinkedIn, StepStone or the Bundesagentur is fetched; tracking links are not stored: LinkedIn postings keep the bare job link, StepStone postings link to the alert mail, Bundesagentur postings keep the job link with its reference number; StepStone's estimated salaries are never treated as the employer's figure |
| List of the agent search | A local CSV file | Job board links in it are never requested; an employer's page is read once, only where robots.txt allows it. Employers whose own job list can be read join the watchlist |
| Employer's own posting (for alert postings without text) | Claude web search names a link; only the employer's site or ATS is used, never a job board, and only where robots.txt allows it | The page must be a posting with the same title; it is fetched once |
| [ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) | Daily XML, once per scoring run | Source named; used only to convert foreign salaries |
| [Himalayas](https://himalayas.app) | Search API without a key, with a short keyword list (never the whole feed), jobs open in Germany, once a day | Name and link Himalayas; keep its application link unchanged; show jobs only in apps you operate; remove jobs once they expire, so they are deleted after their expiry date and stay out of the market statistics |

The terms, documentation and robots.txt of Himalayas, softgarden, Teamtailor, d.vinci,
Workable and Lever were read on 2026-12-23. Checked and not connected:

| Source | Why not | Checked |
|---|---|---|
| LinkedIn, StepStone, Bundesagentur (pages) | Terms rule out automated access; only their alert mails are read | 2026-11-30 |
| Adzuna | Terms rule out aggregate analysis without written consent; the API gives excerpts only | 2026-11-30, 2026-12-22 |
| Jooble | No API terms that fit this use | 2026-12-22 |
| Careerjet | Terms do not allow storing the results | 2026-12-22 |
| JOIN (API) | Needs a token of the employer | 2026-12-23 |
| SmartRecruiters (API) | robots.txt closes the API host to all bots | 2026-12-23 |
| Workday | No documented public access to the job lists | 2026-12-22 |
| Zoho Recruit | The feed is meant for the employer only | 2026-12-22 |
| Remotive | Few postings; terms and robots.txt contradict the API's release | 2026-12-03, 2026-12-22 |
| RemoteOK, Working Nomads | Hardly any jobs open in Germany | 2026-12-22 |
| GermanTechJobs | Terms rule out automated access without written permission | 2026-12-22 |

## Market tracking

Every Monday a Telegram report sums up the previous week: new jobs and postings
per source, share of remote postings, the most requested skills and how long
postings stay online. Every number comes from a SQL view (`market_*`, see
`db/migrations/20261203100000_market_tracking.sql`); the report only formats them.

- **Weeks** count postings by the source's own publication date, so a feed that
  reaches seven days back fills a week completely whenever it is read first.
  A job posted twice (two cities, two boards) counts once in the total.
- **Skills** come from a fixed keyword dictionary (`config/skills.json`) applied
  to the title, the tags and the requirements section of each posting, not
  from a model: it costs nothing and covers every stored job. A company's
  description of itself ("our agentic platform") does not count.
- **Lifetimes** are measured only where the source says when a posting closes.
  Jobicy has a status endpoint; open postings are checked daily, for up to 60 days.
  The median uses a Kaplan–Meier estimate with late entry, because postings
  that are still open and postings that were already online before the first
  fetch would otherwise bias it. Arbeitnow gives no such signal: its list
  holds about a week of postings on ~20 pages, the radar reads the newest 2 to 6,
  and a posting missing from them has usually just moved further back.
  Job alert mails do not give one either; the report says so instead of
  guessing.
- **Reporting speed** (goal: reported within 3 hours of the first signal,
  applied within 24) comes from one SQL function, `posting_speed(week)`
  (`db/migrations/20261221100000_posting_speed.sql`), which the weekly report
  and `npm run measure` both read; `src/lib/speed.js` counts and formats.
  "Reported" is a posting's earliest notification, instant report or morning
  digest. The first signal is the same as in the instant report (function
  `first_signal`): the arrival of the alert mail, else the first fetch, the
  earliest of all variants seen in the 14 days before. It is not the
  posting's publication: alerts only tell when the mail came, a feed may list
  an older posting, and Personio gives only the creation date. Postings from
  the agent search count from the publication day its list gives (from 00:00;
  `first_signal` now in `db/migrations/20261221120000_agent_published_day.sql`),
  else from the import of the list, and are shown apart.
  "Applied" is the status "beworben" on the job list; a later status
  overwrites its time, so those postings drop out of the number.

## Measured results

Measured against my own hand-labelled set of real postings (the goldset). The
postings and labels stay private, so these numbers cannot be recomputed from
this repository. With about 30 reference postings, one or two postings more or
less are chance.

| What | Result | When |
|---|---|---|
| Recall: reference postings the radar knows and would show | 17 of 32 (target 20 of 33; lowered from 24 on 2026-12-17) | 2026-12-09 |
| … of those from career pages / ATS and the Bundesagentur / alert mails | 6 of 9 / 10 of 14 / 1 of 10 | 2026-12-09 |
| Closed postings recommended as open | 0 | 2026-12-09 |
| Model fit vs. my own rating, 33 postings rated by both | mean deviation 1.1 points, bias +0.2 | 2026-12-07 |
| Reference postings scored as Treffer or Prüffall | 17 of 20 scored | 2026-12-08 |
| Invented cases through scope, rules and result classes (`npm run eval`) | 77 of 77 as expected | every commit |
| Reported within 3 / 12 / 24 hours of the first signal (157 postings; instant report live only from Dec 19) | 22 % / 42 % / 55 %, median 22 h; alert mails 2 % / 19 % / 36 %, feeds 63 % / 63 % / 77 % | 2026-12-14 to 12-20 |
| Model cost, first week (1,228 postings scored, 40 by Sonnet, plus 99 web searches) | 3.55 USD | 2026-12-07 to 12-14 |

Most missing alert postings are older than the alerts themselves, so no alert
mail will ever carry them; the recall is measured again with postings published
after the alerts started.

## Limits

- **The fact check of a draft reads words, not meaning.** It knows only the tools in
  `config/skills.json`, and it cannot tell that a literal quote has nothing to do
  with the sentence. Read every draft before you send it.

- **Alert mails carry little text.** LinkedIn and StepStone mails give a title,
  a company and a link. Without the employer's own posting the model judges by
  title alone, and the digest marks it so.
- **No pages of LinkedIn, StepStone or the Bundesagentur are fetched** (their
  terms), so a posting that is only there reaches the radar only through an
  alert mail.
- **Career pages that build themselves with JavaScript** (Workday, some Zoho
  pages) and sites whose robots.txt keeps AI crawlers out are not read.
- **The model varies.** Haiku can rate the same posting one point apart on two
  runs; the rules that exclude are code, not model output, so they do not vary.
- **The hybrid search is built but does not rank.** Every posting gets an
  embedding and a full-text index, but scoring every candidate costs about
  0.1 cent, so the radar has not needed a preselection yet.
- **One machine.** The radar runs on one Windows PC. It can wake the PC from
  sleep, but when the PC is off, nothing is fetched, and everything catches up
  at the next start.
- **Gmail access in test mode** expires every 7 days and has to be reconnected
  until the Google app is published. The morning digest reminds the day before
  and on the day. After every reconnect, open `12 Fetch Alert Mails` in n8n and
  click "Execute workflow" (its manual trigger "Gmail reconnected") once: that
  reads the mails and stores the time the reminder counts from. So run `12` by
  hand only after a reconnect.
