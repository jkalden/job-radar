# Backup, restore and the server

[Back to the README](../README.md)

## Backup

`npm run backup` dumps both databases (radar and n8n, `pg_dump -Fc`) into one
folder `backups/<UTC time>/` together with `fingerprint.json`: the exact row
count of every table, extensions, own functions, table grants per role and the
roles. The folder gets its name only after the last dump, so a broken backup
never looks complete. `--keep N` then deletes all but the newest N sets and
leaves every other file in `backups/` alone.

## Restore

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

## Moving to a Linux server

The radar is meant to move to a small Linux server; [deploy/server-move.md](../deploy/server-move.md)
walks through it: hardening, Docker, Tailscale, the trial run, the switch-over,
the way back, and the rule that two radars never run at the same time. On the
server `.env` sets `COMPOSE_FILE=docker-compose.yml:docker-compose.server.yml`.
There, the agent search runs on a laptop; `scripts/agent-push.ps1` copies its new
lists to the server's pickup folder with `scp` and needs nothing else from this
repository (`.\agent-push.ps1 -Folder <lists>`, server name in `RADAR_SSH_HOST`,
`-SelfTest` checks it).
