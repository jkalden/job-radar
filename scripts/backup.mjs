// Dumps both databases (radar and n8n) into one set folder in backups/, with a
// fingerprint for the check after a restore (scripts/restore.mjs). The same set
// serves the nightly backup, the move to the server and the way back.
//
//   npm run backup                        one set, keeps all older sets
//   npm run backup -- --keep 14           and deletes all but the newest 14 sets
//   npm run backup -- --container NAME    dumps a named container instead of the Compose service
//
// Needs only the running Postgres container; n8n may run.
import { closeSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DATABASES, FINGERPRINT_SQL, pgStream, psqlValue, setName, setsToPrune } from './lib/backup.mjs';

const { values } = parseArgs({ options: { keep: { type: 'string' }, container: { type: 'string' } } });
const keep = values.keep === undefined ? undefined : Number(values.keep);
if (keep !== undefined) setsToPrune([], keep); // rejects a bad --keep before any work
const target = { container: values.container };

const root = 'backups';
const name = setName(new Date());
const partial = join(root, `${name}.partial`);
mkdirSync(partial, { recursive: true });

try {
  const fingerprint = {};
  for (const [label, variable] of Object.entries(DATABASES)) {
    const started = Date.now();
    // shortcut: counts and dump are two snapshots, so a write in between shows as a
    // difference after restore; stop n8n first when the set must match exactly (the move).
    fingerprint[label] = JSON.parse(psqlValue(target, label, FINGERPRINT_SQL));
    const file = join(partial, `${label}.dump`);
    const fd = openSync(file, 'w');
    try {
      pgStream(target, `pg_dump -U "$POSTGRES_USER" -d "$${variable}" -Fc`, { stdout: fd });
    } finally {
      closeSync(fd);
    }
    const mb = (statSync(file).size / 1e6).toFixed(1);
    console.log(`${label}: ${mb} MB in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
  writeFileSync(join(partial, 'fingerprint.json'), JSON.stringify(fingerprint, null, 2) + '\n');
  renameSync(partial, join(root, name));
  console.log(`backup set ${join(root, name)}`);
} catch (error) {
  rmSync(partial, { recursive: true, force: true });
  console.error(`backup failed: ${error.message}`);
  process.exit(1);
}

if (keep !== undefined) {
  for (const old of setsToPrune(readdirSync(root), keep)) {
    rmSync(join(root, old), { recursive: true });
    console.log(`deleted old set ${old}`);
  }
}
