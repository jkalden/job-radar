# Daily run

[Back to the README](../README.md)

What runs when, how a posting gets its result, and what to do when the Gmail access expires.

## The whole flow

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

## Schedule

A round runs every two hours from 07 to 21 (07, 09, … 21, Europe/Berlin); ":20" below means minute 20 of each round.

| Time | Workflow | What it does |
|---|---|---|
| every round, :00–:14 | `01`, `05`, `12`, `08` | Fetch Arbeitnow, Jobicy and the ATS feeds of the employers on the watchlist (Workable at most once a day); read new job alert mails under one Gmail label, read-only |
| 07:12 | `07 Fetch Himalayas` | Search Himalayas for the keywords in `config/scope.json` (`himalayas_search`), jobs open in Germany, newest 60 per keyword |
| 07:16 | `10 Fetch Career Pages` | Fetch the career pages of the other employers on the watchlist, once a day |
| every round, :20 and :46 | `04 Process New Jobs` | Fixed rules, embeddings, skills and the posting key for new jobs; deletes expired postings where a source's terms require it |
| every round, :30 and :50 | `09 Score Jobs` | Claude Haiku reads each job that passed the rules (Sonnet when the answer is unusable or uncertain), within a monthly budget; the radar then sorts it into Treffer, Prüffall or Ausschluss. Then it drafts a cover letter for new Treffer (see [application drafts](application-drafts.md)) |
| every round, :40 | `13 Find Alert Postings` | Alert postings without text that the title alone rates fit 4 or more: Claude with web search looks for the same posting on the employer's own site or ATS (at most 40 a day and 12 USD a month of the budget, so scoring keeps the rest); a found page with the same title adds its text to the job, which is then checked and scored again |
| hourly from 07 to 22 | `03 Morning Digest`, instant report | A short Telegram message as soon as there are new Treffer or Prüffälle, each with the age of its first signal (arrival of the alert mail, the publication day the agent search's list gives, marked "ca." as only the day is known, else first seen in a feed or import) and "bewerben bis" (first signal + 24 hours; when that has passed, the message says so instead of a past time); no new ones, no message. A posting the agent search's list dates more than 7 days back waits for the digest. New means scored since the last morning digest, so switching it on sends no backlog. "Anzeige öffnen" and the first load of a newly watched company wait for the digest. Each posting is reported once, here or in the digest; after a failed delivery it counts as not reported and comes an hour later |
| from 08:00, hourly until sent | `03 Morning Digest` | One Telegram message a day with everything not yet reported: each new Treffer with company, title, link, one sentence on the fit, which of the candidate's projects proves the main requirement and the main gap; then the Prüffälle with their open question; then the state of every source, and on the day before and the day of its weekly expiry a reminder to reconnect Gmail |
| 07:55 | `15 Recheck Postings` | Fetches the own page of every Treffer and Prüffall from an employer site or ATS (last 30 days) once more; a 404, a redirect away from the posting or "archiviert" marks it closed, so the digest never reports it. Never LinkedIn, StepStone or the Bundesagentur |
| Mondays | `06 Weekly Report` | Market statistics, the reporting speed of the week (share of postings first reported within 3, 12 and 24 hours of their first signal, split by alert mails, feeds and the agent search, and the time from first signal to "beworben", which a later status no longer changes: `jobs.applied_at`), what the market scope dropped (count by reason, 20 titles), and the last `npm run measure` |
| Sundays | `11 Find Employers` | Claude with web search looks for the job pages of companies known only by name (up to 20 a week, including the companies of promising alert postings) and for employers that post matching jobs on their own site; every page is checked (robots.txt, readable list) before it joins the watchlist |
| on request | `14 Jobs Page` | http://localhost:5678/webhook/stellen: every posting a model scored in the last 30 days as one page, with its application deadline and an application status to set per posting (beworben, Gespräch, Angebot, Absage, kein Interesse) and the candidate's own verdict "relevant: ja/nein" for the weekly precision; with the age since the first signal (hover: mail arrival, first fetch, publication day from the agent search's list or agent import); filterable by result, source, status, text, "still open" (online, deadline not passed) and "younger than 24 h", sorted by date or by fit (`?sort=fit` opens the best fits first); postings with a status stay on it after 30 days. Built from the database on each request, reachable only from this computer (n8n listens on 127.0.0.1). The status goes to `POST /webhook/stellen/status` and is written to every stored variant of the posting. n8n serves the page in a sandbox without an origin of its own, so the browser sends `Origin: null`, as any sandboxed frame does; the webhook therefore only saves when the request carries a random secret (`app_settings` key `status_token`) that is built into the page. The page itself may only be read across origins by `http://localhost:5678` and `http://127.0.0.1:5678`, so no other site can read the list or the secret. A posting with a cover letter draft links to its page, `/webhook/stellen/entwurf?job=<id>` |

## Catching up after a pause

Every step catches up after the computer was off: when n8n starts, each fetch whose last success is older than its cycle (two hours; career pages: not yet today) runs at once, from 07:00 on; `04` and `09` after 5 and 10 minutes, the lookup after 20, `04` and `09` again after 28 and 32 minutes for the postings it found, the recheck after 36 and the digest or instant report after 40; the hourly check holds back until then. After a longer pause the alert mails are read as far back as needed (at least 7, at most 60 days) and Arbeitnow up to 20 pages. Arbeitnow reads 2 pages when its last round was at most 3 hours ago and 6 after a longer gap, so also in the 07:00 round. An error is reported on Telegram once a day per workflow and message, not in every round.

## Waking the PC

Optional, on Windows: wake the PC for the morning run. It has to sleep, not be
shut down, with the user signed in.

```powershell
.\scripts\wake-radar.ps1 -Install     # 06:55 and after every wake-up; agent pickup hourly at :50; -Uninstall removes both
```

The Windows task "Job-Radar wake" starts this morning run from sleep (`scripts/wake-radar.ps1`): it wakes the PC at 06:55, restarts n8n if the PC slept since n8n started (n8n's timers stand still during sleep), runs `npm run measure` on Mondays and keeps the PC awake until the digest is sent, at most 95 minutes. The same task runs after every wake-up from sleep during the day, so a round after a nap starts on time; it then waits for the catch-up round. The task "Job-Radar agent pickup" imports new lists of the agent search hourly at minute 50 (see [agent search](agent-search.md)).

## Results

Every scored job gets one of these results (`src/lib/classify.js`); below the threshold without any of them it is "unter der Schwelle":

- **Treffer:** fit at the threshold or above, nothing decisive open. Hints such as "Bewerbungsfrist 18.01." (an application deadline at most 7 days ahead, always the first hint), "Gehaltsangebot klären" (a salary range across the minimum), "Starttermin klären" ("ab sofort") or "befristet" (fit −1) stay with it.
- **Prüffall:** fit at the threshold or above, but something decisive is open: a fixed office rhythm longer than a month, "hybrid" or "mobiles Arbeiten" without its extent, a region such as "Remote EMEA" or a place the lists do not know, an unusual contract (project contract, temporary agency work). The digest lists these separately, with the question. A text silent on remote work counts as fully remote when the source's own data says remote (JSON-LD `TELECOMMUTE`, an ATS or board flag); a posting that names no contract type gets the hint "Vertragsart nicht genannt".
- **Anzeige öffnen:** below the threshold, but either an alert posting known only by its title, whose title names the kind of work (AI, automation, LLM, agents, workflows, ops, data), or a posting the agent search rates 6 or more: never dropped, the digest lists it in its own section to open by hand.
- **Ausschluss:** a must-have is clearly broken: on-site, fixed office days every week or every month, home office only on some days or by arrangement ("tageweise", "nach Absprache", "Homeoffice möglich" without a share, "hybrid") unless full remote is offered somewhere, a required language besides German and English, residence only abroad, part-time only, freelance, internship or apprenticeship, a stated maximum salary below the minimum (monthly figures ×12, hourly ×1,700, other currencies at the day's ECB rate, part-time figures scaled to full-time), a binding start before the earliest possible date, an application deadline already passed on the scoring day, training or client work as the core of the role.

## Deadlines

The model writes an application deadline day first, as the posting does ("15.01.2027", or "31.03." without a year); the radar reads a date without a year as its next occurrence from the publication day. "Laufend" or "bis die Stelle besetzt ist" is no deadline. schema.org `validThrough` on career pages is not used: where employers set it, it was 90 to 261 days after publication and never matched a deadline in the text. The digest skips a posting whose deadline passed after it was scored.

## What the model decides and what the code decides

The model reports what the posting says (office rhythm, residence, start date, the salary as written); the radar draws the conclusions, so they are the same for every model and can be tested offline (`eval/cases.json`). Anything the posting does not state never excludes; it shows up as an open point ("Gehalt unbekannt"). The same posting found again on another portal or under a title variant ("AI Engineer (m/w/d) – remote" / "AI Engineer") is never recommended twice; "Senior Automation Engineer" and "Automation Engineer" stay apart. "No new jobs" is only said when every source ran; a failed source, a failing company feed, unscored jobs or an exhausted budget are named in the message.

## Reconnecting Gmail

**Gmail access in test mode** expires every 7 days and has to be reconnected
until the Google app is published. The morning digest reminds the day before
and on the day. After every reconnect, open `12 Fetch Alert Mails` in n8n and
click "Execute workflow" (its manual trigger "Gmail reconnected") once: that
reads the mails and stores the time the reminder counts from. So run `12` by
hand only after a reconnect.
