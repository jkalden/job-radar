# job-radar

[![CI](https://github.com/jkalden/job-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/jkalden/job-radar/actions/workflows/ci.yml)

A personal job radar for AI automation roles, built with [n8n](https://n8n.io), Postgres and
Claude. In daily use since 2026-12-07.

## The problem

Postings for AI automation roles are spread over job boards, alert mails and
employers' career pages. The same job appears several times under different titles, and some "remote"
jobs turn out to be hybrid in the last paragraph. Checking all of that by hand every day
is slow, and good postings are found late.

## What the radar does

- **Collects** new postings from job APIs, employers' job feeds and job alert mails every two
  hours, and from career pages once a day.
- **Merges** the same posting across sources and **filters** with fixed rules.
- **Scores** what is left against my profile: Claude Haiku first, Claude Sonnet when the answer
  is invalid or uncertain.
- **Reports** new matches on Telegram and shows everything in a local job list with an
  application status.
- **Drafts** a cover letter for strong matches and marks statements whose proof it cannot find
  in the CV. It never sends an application.

The interface is German. A *Treffer* is a match, a *Prüffall* fits but has a decisive open
question, an *Ausschluss* breaks a must-have.

![Job list with invented postings: result and fit score, title, company, application status, sources, deadline and age](guide/images/job-list.png)

*The local job list, rendered by the radar's own code. All postings and companies are invented.*

<img src="guide/images/telegram-report.png" width="420" alt="Telegram-style message with one match and one case to check, each with the age of the posting, the fit score and a reason">

*An instant report. The text comes from the radar's own formatter with invented postings; the
chat window around it is a rebuilt view, not a screenshot of Telegram.*

## Architecture

```mermaid
flowchart LR
  A[Job APIs, employer feeds,<br>career pages] --> N[Normalize and<br>merge duplicates]
  G[Job alert mails,<br>read-only] --> N
  S[List of a separate<br>agent search] --> N
  N --> P[(Postgres)]
  P --> R[Fixed rules]
  R --> H[Claude Haiku,<br>Sonnet if in doubt]
  H --> C[Result decided<br>in code]
  C --> T[Telegram reports]
  C --> J[Local job list]
  C --> D[Cover letter draft,<br>checked against the CV]
  P --> M[Weekly market report]
```

The radar consists of 15 active n8n workflows. Their logic lives in this repository as plain JavaScript and
SQL files with unit tests; a build step puts it into the workflow files, and CI fails when the two
differ. Every model call is stored with its cost, and a monthly budget stops scoring before it is
exceeded. The full flow and the schedule are in [daily run](guide/daily-run.md), the reasons in
[design decisions](guide/design-decisions.md).

<img src="guide/images/n8n-workflow.png" alt="n8n canvas of the scoring workflow: triggers and config files on the left, the Haiku and Sonnet scoring steps on top, the cover letter draft steps below">

*The workflow `09 Score Jobs` in n8n: Claude Haiku scores each posting, Sonnet steps in when
needed, and the lower branch drafts cover letters.*

## Measured results

From real runs against about 30 postings I labelled by hand. That set stays private, so one or two
postings more or less are chance and the numbers cannot be recomputed from here.

| What | Result | Measured with |
|---|---|---|
| Recall: reference postings the radar knows and would show | **16 of 33**, target 20 | `npm run recall`, 2026-12-21 |
| … from ATS feeds and Bundesagentur / career pages / alert mails | 10 of 14 / 5 of 9 / 1 of 10 | `npm run recall`, 2026-12-21 |
| Reference postings recommended although closed | 1 | `npm run recall`, 2026-12-21 |
| Precision of the cases to check (*Prüffälle*) | 6 of 17, provisional: 41 not marked yet | `npm run measure`, 2026-12-21 |
| Reported within 3 / 24 hours of the first signal, 157 postings | 22 % / 55 % | `npm run measure`, 2026-12-14 to 12-20 |
| Model cost for one week: 1,247 postings scored, 208 web searches | 4.71 USD | cost tables, 2026-12-14 to 12-20 |
| Invented cases through rules and result classes | 81 of 81 | `npm run eval`, 2026-12-23 |
| Unit tests | 287 passed | `npm test`, 2026-12-23 |

The recall misses its target; 9 of the 17 missing postings were expected from alert mails. Earlier runs, the split by source and
how each number is counted are in [measurements](guide/measurements.md).

## Stack

| Part | Choice |
|---|---|
| Orchestration | n8n 2.x, Code nodes in a separate task runner container |
| Storage | Postgres 17 with pgvector, plain SQL migrations (dbmate) |
| Embeddings | multilingual-e5-small via onnxruntime in a local container: no API, no cost, no data leaves the machine |
| Scoring | Claude Haiku, escalating to Claude Sonnet when the answer is invalid or uncertain |
| Notifications | Telegram |
| Code node logic | Plain `.js` files in this repository, unit-tested with `node:test`, no npm dependencies |

## Quick start

Tests and eval cases need only Git and Node.js 22+, no accounts and no Docker:

```sh
git clone https://github.com/jkalden/job-radar.git
cd job-radar
npm test
npm run eval
```

The radar itself also needs Docker Desktop:

```sh
npm run init-env        # creates .env with random secrets (never committed)
npm run model:download  # embedding model, ~470 MB, pinned revision, SHA-256 checked
docker compose up -d    # starts Postgres, n8n, the task runner and the embedder
docker compose run --rm dbmate up   # applies the migrations
```

n8n is then available at <http://localhost:5678>. All ports bind to `127.0.0.1` only. For real runs,
copy `criteria.example.json` and `profile.example.json` in `config/` to `criteria.json` and
`profile.json`, create the credentials in n8n (Postgres, Anthropic, Telegram, Google) and load the
workflows with `npm run import-workflows`; [development](guide/development.md) has the details.

## Limits

- **Alert mails carry little text.** LinkedIn and StepStone mails give a title, a company and a
  link. Without the employer's own posting the model judges by title alone, and the digest says so.
- **No pages of LinkedIn, StepStone or the Bundesagentur are fetched** (their terms). A posting
  that is only there reaches the radar only through an alert mail.
- **Some career pages are not read:** those that build themselves with JavaScript (Workday, some
  Zoho pages) and sites whose robots.txt keeps AI crawlers out.
- **The model varies.** Haiku can rate the same posting one point apart on two runs. The rules that
  exclude are code, so they do not vary.
- **The fact check of a draft reads words, not meaning.** Every draft has to be read before it is sent.
- **The hybrid search is built but does not rank.** Every posting gets an embedding and a full-text
  index, but scoring a posting costs about 0.2 cents, so a preselection has not been needed yet.
- **One machine.** The radar runs on one Windows PC. When it is off, nothing is fetched, and
  everything catches up at the next start.
- **Gmail access expires every 7 days** while the Google app is in test mode, and has to be
  [reconnected by hand](guide/daily-run.md#reconnecting-gmail).

## More

| Page | Content |
|---|---|
| [Design decisions](guide/design-decisions.md) | Six decisions with their reason and their price |
| [Daily run](guide/daily-run.md) | Schedule, catching up after a pause, how a posting gets its result |
| [Application drafts](guide/application-drafts.md) | Which postings get a draft, what the fact check does |
| [Agent search](guide/agent-search.md) | Importing the list of a separate agent search |
| [Data sources](guide/sources.md) | Access, terms and attribution per source, and what was left out |
| [Measurements](guide/measurements.md) | All results with date and command, market tracking |
| [Development](guide/development.md) | Repository layout, all scripts, the publish-safety scan |
| [Operations](guide/operations.md) | Backup, restore, [moving to a server](deploy/server-move.md) |

Every posting in a report names its source and links to it; no job data is stored in this
repository. Code under the [MIT license](LICENSE).
