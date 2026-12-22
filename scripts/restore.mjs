// Restores a backup set (scripts/backup.mjs) into an empty Postgres instance
// and checks the result against the set's fingerprint.
//
//   npm run restore                            newest set in backups/
//   npm run restore -- backups/2026-12-21T0330Z
//   npm run restore -- --container NAME        a named container instead of the Compose service
//
// The instance must be new: its volume created with the same .env, so
// db/init/01-databases.sh has made the roles and both empty databases. Start
// only Postgres (`docker compose up -d postgres`), never n8n: n8n would create
// its tables, and the restore refuses any database that already has tables.
import { closeSync, existsSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  compareFingerprints, completeSets, DATABASES, FINGERPRINT_SQL, pgStream, psqlValue, USER_TABLES_SQL,
} from './lib/backup.mjs';

const { values, positionals } = parseArgs({ options: { container: { type: 'string' } }, allowPositionals: true });
const target = { container: values.container };

const newest = completeSets(existsSync('backups') ? readdirSync('backups') : []).at(-1);
const dir = positionals[0] ?? (newest && join('backups', newest));
if (!dir) fail('no backup set in backups/');
for (const file of ['fingerprint.json', ...Object.keys(DATABASES).map((label) => `${label}.dump`)]) {
  if (!existsSync(join(dir, file))) fail(`${join(dir, file)} is missing`);
}
const expected = JSON.parse(readFileSync(join(dir, 'fingerprint.json'), 'utf8'));

// Check every database before touching any, so a refused restore changes nothing.
for (const label of Object.keys(DATABASES)) {
  const tables = Number(psqlValue(target, label, USER_TABLES_SQL));
  if (tables > 0) fail(`database ${label} already has ${tables} tables; restore only into a new instance`);
}

const actual = {};
for (const [label, variable] of Object.entries(DATABASES)) {
  const started = Date.now();
  const fd = openSync(join(dir, `${label}.dump`), 'r');
  try {
    // Owners and grants come from the dump; the roles exist from db/init.
    pgStream(target, `pg_restore -U "$POSTGRES_USER" -d "$${variable}" --single-transaction --exit-on-error`, { stdin: fd });
  } finally {
    closeSync(fd);
  }
  psqlValue(target, label, 'ANALYZE');
  actual[label] = JSON.parse(psqlValue(target, label, FINGERPRINT_SQL));
  console.log(`${label}: restored in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

const differences = compareFingerprints(expected, actual);
if (differences.length) {
  console.error(`restored, but ${differences.length} differences to the fingerprint:`);
  for (const line of differences) console.error(`  ${line}`);
  process.exit(1);
}
const tables = Object.values(actual).reduce((n, db) => n + Object.keys(db.tables).length, 0);
console.log(`restore of ${dir} matches its fingerprint (${tables} tables, extensions, functions, grants, roles)`);

function fail(message) {
  console.error(`restore: ${message}`);
  process.exit(1);
}
