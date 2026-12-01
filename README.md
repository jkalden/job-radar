# job-radar

A personal job radar for AI automation roles. It collects new postings every day,
removes duplicates across sources, scores them against my criteria with a
rules → small model → larger model chain, sends a morning digest to Telegram and
tracks the market over time (new postings per week, how long they stay online,
which skills are in demand).

Built with [n8n](https://n8n.io) and Postgres, running locally in Docker Compose.

> **Status:** work in progress, stage 0 of 9 (foundation). See [PLAN.md](PLAN.md) (German).

## Stack

| Part | Choice |
|---|---|
| Orchestration | n8n 2.x, Code nodes in a separate task runner container |
| Storage | Postgres 17, plain SQL migrations (dbmate) |
| Scoring | Claude Haiku, escalating to Claude Sonnet when the answer is invalid or uncertain |
| Notifications | Telegram |
| Code node logic | Plain `.js` files in this repository, unit-tested with `node:test` |

## Quick start

Requirements: Docker Desktop, Node.js 22+, Git.

```sh
npm run init-env        # creates .env with random secrets (never committed)
docker compose up -d    # starts Postgres, n8n and the task runner
```

n8n is then available at <http://localhost:5678>. All ports bind to `127.0.0.1` only.

## Repository layout

| Path | Content |
|---|---|
| `src/lib/` | Pure functions: normalizing, URL cleaning, duplicate keys, market scope, rules, Telegram formatting |
| `src/nodes/` | One small entry per n8n Code node; the only files that use n8n globals |
| `dist/` | Built Code node code (`npm run build`, not committed): paste into the Code node |
| `config/` | Market scope and criteria; mounted read-only into n8n at `/config` |
| `db/migrations/` | Schema as plain SQL (dbmate): `docker compose run --rm dbmate up` |
| `db/queries/` | The SQL used by the Postgres nodes, one file per node |
| `test/` | `node:test` unit tests; `test/fixtures/` holds invented data only |
| `workflows/` | Cleaned n8n workflow exports (`npm run export-workflows`) |
| `docs/` | Learning notes, one section per stage |

Code nodes cannot import files, so `npm run build` bundles each entry with its
imports into one script, written in plain ASCII so copy and paste cannot mangle
umlauts. A test runs the built code in a sandbox that offers only what n8n's task
runner provides (no `URL`, no `require`).

`npm run export-workflows` exports the workflows whose name starts with two digits
from the running n8n and keeps only name, nodes, connections and settings. The raw
export also contains the owner's name and e-mail, instance ids and timestamps; that
never reaches the repository.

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

To be documented as sources are added. Only sources whose terms permit automated
access are used; job alert mails are read with a read-only mailbox scope.
