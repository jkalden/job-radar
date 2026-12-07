# job-radar

A personal job radar for AI automation roles. It collects new postings every day,
removes duplicates across sources, ranks them against my profile with a local
hybrid search (full text + vectors), scores the best candidates with a
rules → small model → larger model chain, sends a morning digest to Telegram and
tracks the market over time (new postings per week, how long they stay online,
which skills are in demand).

Built with [n8n](https://n8n.io) and Postgres, running locally in Docker Compose.

> **Status:** in daily use since 2026-12-07 with Arbeitnow, Jobicy and company feeds; job alert mails (LinkedIn, StepStone, Bundesagentur) are being connected. See [PLAN.md](PLAN.md) (German).

## Daily run

| Time | Workflow | What it does |
|---|---|---|
| 07:00–07:16 | `01`, `05`, `08`, `10` | Fetch Arbeitnow, Jobicy and the employers on the watchlist: their Personio, Greenhouse, Ashby or Recruitee feed, or their career page |
| 07:20 | `04 Process New Jobs` | Fixed rules, embeddings, skills and the posting key for new jobs; deletes expired postings where a source's terms require it |
| 07:30 | `09 Score Jobs` | Claude Haiku reads each job that passed the rules once (Sonnet when the answer is unusable or uncertain), within a monthly budget |
| from 08:00, hourly until sent | `03 Morning Digest` | One Telegram message a day: each new recommendation with company, title, link, one sentence on the fit and what the posting leaves open; then the state of every source |
| Mondays | `06 Weekly Report` | Market statistics |
| Sundays | `11 Find Employers` | Claude with web search looks for the job pages of companies known only by name and for employers that post matching jobs on their own site; every page is checked (robots.txt, readable list) before it joins the watchlist |

Every step catches up after the computer was off. A job is recommended only when the model scores it at the fit threshold or above **and** it violates no hard criterion: a stated maximum salary below the minimum, part-time only, fixed office days every week, on-site, fixed-term or freelance, training or client work as the core of the role. Anything the posting does not state never excludes; it shows up as an open point ("Gehalt unbekannt"). The same posting found again on another portal or under a title variant ("AI Engineer (m/w/d) – remote" / "AI Engineer") is never recommended twice; "Senior Automation Engineer" and "Automation Engineer" stay apart. "No new jobs" is only said when every source ran; a failed source, a failing company feed, unscored jobs or an exhausted budget are named in the message.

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

n8n is then available at <http://localhost:5678>. All ports bind to `127.0.0.1` only.

## Repository layout

| Path | Content |
|---|---|
| `src/lib/` | Pure functions: normalizing, URL cleaning, duplicate keys, market scope, rules, Telegram formatting |
| `src/nodes/` | One small entry per n8n Code node; the only files that use n8n globals |
| `dist/` | Built Code node code (`npm run build`, not committed) |
| `config/` | Market scope, skill dictionary, criteria and search profile; mounted read-only into n8n at `/config`. `criteria.json` and `profile.json` are personal and stay local; the repo has `*.example.json` |
| `embedder/` | The local embedding service (Python, onnxruntime), reachable only inside Docker |
| `db/migrations/` | Schema as plain SQL (dbmate): `docker compose run --rm dbmate up` |
| `db/queries/` | The SQL used by the Postgres nodes, one file per node |
| `workflows/` | The n8n workflows as JSON, the source of truth for what runs |
| `scripts/` | Build, workflow import/export, publish-safety scan, label sampling, eval, comparison with an agent search |
| `eval/` | Invented test postings with expected outcomes for `npm run eval` |
| `test/` | `node:test` unit tests; `test/fixtures/` holds invented data only |

Code nodes cannot import files, so `npm run build` bundles each entry with its
imports into one script, written in plain ASCII so copy and paste cannot mangle
umlauts, and puts it into the matching Code node in `workflows/` (the first line
of the node's code names its source). `npm run check` fails when a workflow holds
outdated code. A test runs the built code in a sandbox that offers only what n8n's
task runner provides (no `URL`, no `require`).

```sh
npm run build                 # bundle Code node code into dist/ and workflows/
npm run import-workflows      # import workflows/ into the running n8n, publish the active ones
npm run export-workflows      # export the project workflows from n8n back into workflows/
npm run rules:recheck         # apply changed criteria to jobs only the rules have judged (-- --apply writes)
npm run eval                  # invented postings through market scope and rules, table of deviations
npm run compare:agent -- private/agent-search/<list>   # does the radar know every job an agent search found?
```

Workflows are stored without local ids: credentials and the error workflow are
referenced by name and resolved on import, so the files work on another n8n
instance once credentials with the same names exist. The raw n8n export also
contains the owner's name and e-mail, version ids and timestamps; the export
script drops them before anything reaches the repository.

## Keeping the repository safe to publish

Real job postings and real mails never enter this repository, only invented test data.
Every commit is scanned first:

```sh
git config core.hooksPath .githooks   # once per clone: enables the pre-commit hook
npm run scan                          # scan everything, on demand
npm test                              # unit tests, including the scanner's own
```

The scan combines [gitleaks](https://github.com/gitleaks/gitleaks) with project-specific
checks: secrets, e-mail addresses, local user paths, a private denylist, and n8n workflow
exports that still contain pinned data, owner details or literal credentials.

## Data sources and attribution

Only sources whose terms permit automated access are used; job alert mails will be
read with a read-only mailbox scope. Every posting in a Telegram message names its
source and links to the listing on that source. No job data is stored in this
repository.

| Source | Access | Terms followed |
|---|---|---|
| [Arbeitnow](https://www.arbeitnow.com) | Job Board API, newest 6 pages once a day | Link back to Arbeitnow |
| [Jobicy](https://jobicy.com) | Jobs API and its batch status endpoint, once a day at minute 07 | Credit Jobicy with a link to the listing; at most hourly, never at minute 00 |
| Employer watchlist | Public job board interfaces (Personio XML, Greenhouse, Ashby, Recruitee) or the career page itself (schema.org JobPosting, else the page text), once a day | robots.txt checked per host; sites that keep AI crawlers out are skipped; a posting counts as closed only after two complete list fetches in a row without it, never because of its detail page |
| [Himalayas](https://himalayas.app) | Search API with a short keyword list (never the whole feed), jobs open in Germany, once a day | Name and link Himalayas; keep its application link unchanged; show jobs only in apps you operate; remove jobs once they expire, so they are deleted after their expiry date and stay out of the market statistics |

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
  holds about a week of postings on ~20 pages, the radar reads the newest 6,
  and a posting missing from them has usually just moved further back.
  Job alert mails will not give one either; the report says so instead of
  guessing.
