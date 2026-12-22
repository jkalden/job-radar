// Backup and restore of both databases (radar and n8n): set names, retention,
// and a fingerprint (row counts, extensions, functions, grants, roles) taken
// at backup time and compared after a restore. Used by scripts/backup.mjs and
// scripts/restore.mjs.
import { execFileSync, spawnSync } from 'node:child_process';

/** Database label -> variable that holds its name inside the Postgres container. */
export const DATABASES = { radar: 'RADAR_DB_NAME', n8n: 'N8N_DB_NAME' };

/** One backup set is one folder named after its UTC start, e.g. 2026-12-21T0330Z. */
export const SET_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{4}Z$/;

export function setName(date) {
  return date.toISOString().slice(0, 16).replace(':', '') + 'Z';
}

/** Complete sets, oldest first. Partial folders and loose files never match. */
export function completeSets(names) {
  return names.filter((name) => SET_PATTERN.test(name)).sort();
}

/** Sets to delete so that the newest `keep` remain. Other files are never touched. */
export function setsToPrune(names, keep) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`--keep must be a whole number of at least 1, got ${keep}`);
  return completeSets(names).slice(0, -keep);
}

// Counts are exact (count(*)), so the fingerprint states the data, not the planner's estimate.
export const FINGERPRINT_SQL = `SELECT json_build_object(
  'tables', (SELECT coalesce(json_object_agg(t.name, t.n), '{}') FROM (
    SELECT format('%I.%I', schemaname, tablename) AS name,
      (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint AS n
    FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')) t),
  'extensions', (SELECT coalesce(json_agg(extname || ' ' || extversion ORDER BY extname), '[]') FROM pg_extension),
  'functions', (SELECT coalesce(json_agg(p.oid::regprocedure::text ORDER BY p.oid::regprocedure::text), '[]')
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')),
  'grants', (SELECT coalesce(json_object_agg(grantee, n), '{}') FROM (
    SELECT grantee, count(*) AS n FROM information_schema.role_table_grants
    WHERE table_schema = 'public' GROUP BY grantee) g),
  'roles', (SELECT json_agg(rolname ORDER BY rolname) FROM pg_roles WHERE rolname !~ '^pg_')
)`;

export const USER_TABLES_SQL = `SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') AND c.relkind IN ('r', 'p')`;

function flatten(value, prefix, out) {
  if (Array.isArray(value)) out[prefix] = [...value].sort().join(', ');
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) flatten(inner, prefix ? `${prefix} > ${key}` : key, out);
  } else out[prefix] = value;
  return out;
}

/** Differences between two fingerprints, one line each; empty when they match. */
export function compareFingerprints(expected, actual) {
  const a = flatten(expected, '', {});
  const b = flatten(actual, '', {});
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
    .filter((key) => String(a[key]) !== String(b[key]))
    .map((key) => `${key}: expected ${a[key] ?? '(missing)'}, got ${b[key] ?? '(missing)'}`);
}

/**
 * docker arguments that run a shell command in the Postgres container: the
 * Compose service by default, or a named container (the restore probe).
 */
export function pgCommand(target, command) {
  return target.container
    ? ['exec', '-i', target.container, 'sh', '-c', command]
    : ['compose', 'exec', '-T', 'postgres', 'sh', '-c', command];
}

/** Runs one SQL statement as the superuser in a database and returns its single value. */
export function psqlValue(target, database, sql) {
  const out = execFileSync('docker', pgCommand(target, `psql -U "$POSTGRES_USER" -d "$${DATABASES[database]}" -tA -v ON_ERROR_STOP=1 -f -`), {
    input: sql,
    stdio: ['pipe', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  }).toString('utf8').trim();
  return out;
}

/** Runs a container command with the given stdin/stdout file descriptors; throws on failure. */
export function pgStream(target, command, { stdin = 'ignore', stdout = 'inherit' } = {}) {
  const result = spawnSync('docker', pgCommand(target, command), { stdio: [stdin, stdout, 'inherit'] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command.split(' ')[0]} exited with ${result.status}`);
}
