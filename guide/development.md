# Development

[Back to the README](../README.md)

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

## Building the workflows

Code nodes cannot import files, so `npm run build` bundles each entry with its
imports into one script, written in plain ASCII so copy and paste cannot mangle
umlauts, and puts it into the matching Code node in `workflows/` (the first line
of the node's code names its source). The Postgres nodes get their query from
`db/queries/` the same way, without the comment lines. `npm run check` fails when
a workflow holds outdated code or SQL, or a query that is not linked to a file. A test runs the built code in a sandbox that offers only what n8n's
task runner provides (no `URL`, no `require`).

## Scripts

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
npm run showcase              # README images from invented postings (test/fixtures/showcase.json; needs Chrome)
npm run relevance -- import <file.csv>   # take the "relevant" column back as marks by hand; those are never overwritten by the agent list
```

The workflows expect four credentials in n8n with exactly these names: `Postgres account`,
`Anthropic account`, `Telegram account` and `Google account` (OAuth, read-only Gmail scope).
The Telegram chat id is a row in `app_settings` (key `telegram_chat_id`); `db/queries/set-setting.sql`
shows how to set it.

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
npm test                              # unit tests, including the scanner's own; with Docker also SQL rules in a throwaway Postgres
```

The scan combines [gitleaks](https://github.com/gitleaks/gitleaks) with project-specific
checks: secrets, e-mail addresses, local user paths, a private denylist, and n8n workflow
exports that still contain pinned data, owner details or literal credentials.
