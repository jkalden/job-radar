// Small helpers around the running Docker Compose stack: the n8n CLI inside
// the n8n container and read-only lookups in n8n's own database.
import { execFileSync } from 'node:child_process';

export function compose(args, { input } = {}) {
  return execFileSync('docker', ['compose', ...args], {
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  }).toString('utf8');
}

export function n8n(args) {
  return compose(['exec', '-T', 'n8n', 'n8n', ...args]);
}

/** Runs one query in n8n's database and returns the rows as objects. */
export function n8nQuery(sql) {
  return query('"$POSTGRES_USER"', '"$N8N_DB_NAME"', sql);
}

/** Runs an SQL script in the job database as the app role (writes). */
export function radarExecute(sql) {
  return compose([
    'exec', '-T', 'postgres', 'sh', '-c',
    'psql -U "$RADAR_APP_USER" -d "$RADAR_DB_NAME" -q -v ON_ERROR_STOP=1 -f -',
  ], { input: sql });
}

/** Runs one read-only query in the job database (role jobradar_ro). */
export function radarQuery(sql) {
  return query('"$RADAR_RO_USER"', '"$RADAR_DB_NAME"', sql);
}

function query(user, database, sql) {
  const wrapped = `SELECT coalesce(json_agg(t), '[]') FROM (${sql}) t`;
  const out = compose([
    'exec', '-T', 'postgres', 'sh', '-c',
    `psql -U ${user} -d ${database} -tA -v ON_ERROR_STOP=1 -f -`,
  ], { input: wrapped });
  return JSON.parse(out.trim());
}

/** Workflows of the local n8n that are not archived. */
export function localWorkflows() {
  return n8nQuery('SELECT id, name, active FROM workflow_entity WHERE NOT "isArchived"');
}

/** Credentials of the local n8n: id, name and type only, never their data. */
export function localCredentials() {
  return n8nQuery('SELECT id, name, type FROM credentials_entity');
}
