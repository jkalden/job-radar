# Learning notes

What I learned in each stage, written so I can explain it in an interview.

## Stage 0 – Local stack

Built myself: n8n owner account, Postgres credential, workflow
`00 Hello Postgres` (Manual Trigger → Postgres → Edit Fields).

### Items

An item is one record that flows through the workflow, a JSON object (in code:
`{ json: { ... } }`). Nodes receive a list of items and by default run once per
item. If the query had returned three rows, Postgres would have produced three
items and Edit Fields would simply have run three times. `{{ $json.server_time }}`
always refers to the item that is currently being processed.

### Credentials

- n8n stores credentials encrypted in its own database, using
  `N8N_ENCRYPTION_KEY` from `.env`.
- A node only holds a reference to the credential (ID and name), never the
  password. A workflow export therefore contains no secret and can go into the
  public repo after the scan.
- One credential serves many nodes. If the password changes, it changes in one
  place.
- Containers reach each other by service name: the host is `postgres`, not
  `localhost` (inside the n8n container, `localhost` is n8n itself).

### Where the data lives

n8n stores workflows, credentials and executions in Postgres (database `n8n`,
because of `DB_TYPE: postgresdb`). Postgres keeps its data in the Docker volume
`db_data`, n8n its local files in `n8n_data`.

- `docker compose down` removes only the containers. Volumes stay, so
  everything is back after `docker compose up -d`.
- `docker compose down -v` also deletes the volumes. Then everything is gone.
- Without the same `N8N_ENCRYPTION_KEY`, stored credentials can no longer be
  decrypted. That is why `.env` has to be kept safe (but never committed).

### Time zones

n8n showed `14:32:59Z` at 15:32 local time. `Z` (Zulu) means UTC. Postgres
`timestamptz` stores the instant in UTC; converting to local time happens only
for display, for example in the Telegram digest via `timezone = Europe/Berlin`.
That avoids daylight saving trouble (in October one local hour exists twice) and
keeps times comparable across systems.

## Stage 1 – First source into the database

Built myself: workflow `01 Fetch Arbeitnow`:
Manual/Schedule Trigger → Start run → Read/Write Files from Disk → Scope config
(Extract from File) → HTTP Request (3 pages) → Normalize Arbeitnow (Code) →
Upsert job → Finish run.

### Items and pagination

One HTTP response is one item, even if it contains 300 postings. With
pagination ("Response Contains Next URL", next URL from `links.next`, at most 3
pages, 1 s pause) the node returns 3 items, one per page.

### Code node modes

- *Run Once for All Items*: the code runs once and sees all items. Needed when
  the number of items changes: 3 pages in, 251 postings out.
- *Run Once for Each Item*: one item in, one item out. Used in stage 3.

The code lives in `src/` and is tested there; `npm run build` bundles it into
`dist/`, and only that output is pasted into the node. The build writes umlauts
as `\u00e4` escapes, because copying via Windows PowerShell 5.1 had turned "ä"
into "Ã¤".

### Configuration from files

`config/` is mounted read-only at `/config`. "Read/Write Files from Disk" reads
the file as binary data; "Extract from File" (JSON) parses it and puts it under
`data`. Search terms can change without touching code.

### Upsert and idempotency

- Upsert = insert if new, otherwise update (`last_seen_at`). A plain insert would
  create a duplicate every day, because postings stay online for weeks.
- Idempotent means: running it twice leaves the data in the same state as running
  it once. "No error" is not enough: a second plain insert would not fail either,
  it would just add duplicates.
- Same posting is recognized by (1) source + source id, (2) `dedupe_key`
  (normalized company + title), (3) otherwise it is new.
- 251 postings in scope but 234 rows: Arbeitnow lists the same position at
  several locations or teams; they share company and title, so the same
  `dedupe_key`. Trade-off: those entries collapse into one job.

### Query parameters

`$1` in the SQL and the value in "Query Parameters" are sent separately. A quote
or malicious text in a posting cannot change the SQL (SQL injection), and odd
characters cannot break the statement.

### Referencing earlier nodes

`$('Node name').first()` / `.all()` read the output of any earlier node, not
only the direct predecessor. "Finish run" uses this for its counts and runs with
"Execute Once", otherwise it would run once per job.

### Runs

Every run writes a row to `runs` (start, end, status, fetched / in scope / new).
Known gap until stage 2: if no posting is in scope, "Finish run" never runs and
the row stays `running`.
