// Queries whose rules live in SQL, run against db/schema.sql in a throwaway
// Postgres container with invented data, never against the radar's database.
// Skipped where Docker or the image is missing (npm test needs no Docker).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const image = /image: (pgvector\/\S+)/.exec(read('docker-compose.yml'))[1];
const skip = spawnSync('docker', ['image', 'inspect', image], { stdio: 'ignore' }).status === 0 ? false : 'needs Docker and the Postgres image';
const container = `job-radar-test-${process.pid}`;
const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const psql = (sql) => docker(['exec', '-i', container, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-qtA', '-v', 'ON_ERROR_STOP=1', '-f', '-'], sql).trim();
/** One query file with its parameters bound as text, as n8n sends them. */
const run = (file, ...params) => `${read(`db/queries/${file}`).trim().replace(/;$/, '')} \\bind ${params.map((p) => `'${p}'`).join(' ')} \\g\n`;

before(() => {
  if (skip) return;
  docker(['run', '-d', '--rm', '--network', 'none', '--name', container, '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image, '-c', 'fsync=off']);
  // Over TCP: the server that initdb starts first listens on the socket only.
  for (let i = 0; spawnSync('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1'], { stdio: 'ignore' }).status !== 0; i += 1) {
    if (i > 100) throw new Error('Postgres did not start');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  }
  psql(read('db/schema.sql'));
  psql(`SET search_path = public;
    INSERT INTO app_settings (key, value) VALUES ('timezone', 'Europe/Berlin'), ('digest_time', '00:00'), ('status_token', 'secret')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    INSERT INTO sources (id, name, kind, gone_signal) VALUES ('gmail', 'Alert-Mails', 'mail', 'none'), ('feed', 'Beispielquelle', 'api', 'none') ON CONFLICT DO NOTHING;`);
});
after(() => { if (!skip) spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' }); });

/** The gmail field of digest-status.sql; all times are SQL expressions. */
function gmail({ runs = [], connected, digests = [] }) {
  return JSON.parse(psql(`BEGIN;
    ${runs.map(([status, at, error]) => `INSERT INTO runs (source_id, status, started_at, finished_at, error) VALUES ('gmail', '${status}', ${at}, ${at}, ${error ? `'${error}'` : 'NULL'});`).join('\n')}
    ${connected ? `INSERT INTO app_settings (key, value) VALUES ('gmail_connected_at', (${connected})::text);` : ''}
    ${digests.map((at) => `INSERT INTO notifications (kind, period_date, job_count, sent_at) VALUES ('morning_digest', (${at})::date, 0, ${at});`).join('\n')}
    ${run('digest-status.sql', '10')}
    ROLLBACK;`).split('|').at(-1));
}
const EXPIRED = 'The credential "Google account" needs to be reconnected.';
// A connect whose 7 days end `days` days from today, at 12:55 in Berlin.
const connect = (days) => `((((now() AT TIME ZONE 'Europe/Berlin')::date + ${days} - 7) + time '12:55') AT TIME ZONE 'Europe/Berlin')`;

test('digest-status: the Gmail reminder comes the day before and on the day, else not', { skip }, () => {
  const due = (days) => gmail({ connected: connect(days), digests: ["now() - interval '1 day'"] });
  assert.deepEqual([7, 2, 1, 0].map((d) => due(d).due), [null, null, 'tomorrow', 'today']);
  assert.match(due(1).expires, /^\d\d\.\d\d\. gegen \d\d:55$/); // the hour shifts in a week with a clock change
});

test('digest-status: the first success after an expired access counts as the connect', { skip }, () => {
  const runs = [['failed', `${connect(1)} - interval '2 hours'`, EXPIRED], ['success', connect(1)], ['success', `${connect(1)} + interval '1 day'`]];
  assert.equal(gmail({ runs }).due, 'tomorrow');
  // A run by hand after that moves it; one from before the expiry says nothing any more.
  assert.equal(gmail({ runs, connected: connect(5) }).due, null);
  assert.equal(gmail({ runs, connected: connect(-3) }).due, 'tomorrow');
  // An ordinary outage is no expiry.
  assert.equal(gmail({ connected: connect(1), runs: [['failed', `${connect(1)} + interval '1 day'`, 'HTTP 503'], ['success', `${connect(1)} + interval '2 days'`]] }).due, 'tomorrow');
  // Expired again and not yet reconnected: the failed source has its own line.
  assert.equal(gmail({ connected: connect(0), runs: [['failed', "now() - interval '1 minute'", EXPIRED]], digests: ["now() - interval '1 day'"] }).due, null);
});

test('digest-status: an unknown connect is named in one digest only', { skip }, () => {
  // Expired by the books two days ago, yet mails still arrive.
  const runs = [['success', `${connect(-2)} + interval '7 days 3 hours'`], ['success', "now() - interval '1 minute'"]];
  const before = `${connect(-2)} + interval '7 days -5 hours'`;
  assert.equal(gmail({ connected: connect(-2), runs, digests: [before] }).due, 'unknown');
  assert.equal(gmail({ connected: connect(-2), runs, digests: [before, "now() - interval '1 day'"] }).due, null);
  // Never connected by the books (new installation).
  assert.equal(gmail({ runs: [['success', "now() - interval '1 hour'"]] }).due, 'unknown');
  assert.equal(gmail({}).due, null);
});

test('instant-due: every hour from 07 to 22, not at night', { skip }, () => {
  // The hour of day is set through the radar's time zone (POSIX zones: hours west of UTC).
  const utcHour = Number(psql("SELECT extract(hour FROM now() AT TIME ZONE 'UTC')::int"));
  const due = (hour) => {
    const west = ((utcHour - hour + 36) % 24) - 12;
    return psql(`BEGIN;
      UPDATE app_settings SET value = 'X${west}' WHERE key = 'timezone';
      INSERT INTO notifications (kind, period_date, job_count) VALUES ('morning_digest', (now() AT TIME ZONE 'X${west}')::date, 0);
      ${run('instant-due.sql', 'false')}
      ROLLBACK;`) !== '';
  };
  assert.deepEqual([6, 7, 21, 22, 23, 0].map(due), [false, true, true, true, false, false]);
});

test('save-application-status: "beworben" keeps its time under later statuses', { skip }, () => {
  /** Applies statuses in order, each `hours` after the one before; returns applied_at as hours before now, or null. */
  const applied = (...steps) => {
    const out = psql(`BEGIN;
      SET search_path = public;
      INSERT INTO jobs (id, title, company, url, dedupe_key, first_source_id, posting_key) OVERRIDING SYSTEM VALUE
        VALUES (1, 'AI Engineer', 'Musterwerk', 'https://example.com/1', 'a', 'feed', 'k'), (2, 'AI Engineer (m/w/d)', 'Musterwerk', 'https://example.com/2', 'b', 'feed', 'k');
      ${steps.map(([status, hours]) => `UPDATE jobs SET application_status_at = application_status_at - interval '${hours} hours', applied_at = applied_at - interval '${hours} hours';
      ${run('save-application-status.sql', '1', status, 'secret', '-')}`).join('\n')}
      SELECT 'applied', array_agg(DISTINCT round(extract(epoch FROM now() - applied_at) / 3600)), count(applied_at),
        (SELECT count(*) FROM posting_speed(date_trunc('week', now() AT TIME ZONE 'Europe/Berlin')::date) WHERE applied_in_week) FROM jobs;
      ROLLBACK;`);
    const [, hours, count, inWeek] = out.split('\n').at(-1).split('|');
    return { hours, count: Number(count), measured: Number(inWeek) };
  };
  const none = { hours: '{NULL}', count: 0, measured: 0 };
  assert.deepEqual(applied(['beworben', 0]), { hours: '{0}', count: 2, measured: 1 });
  for (const later of ['gespraech', 'angebot', 'absage', 'kein_interesse', 'beworben']) {
    const { hours, count } = applied(['beworben', 0], [later, 30]);
    assert.deepEqual([hours, count], ['{30}', 2], later);
  }
  assert.deepEqual(applied(['beworben', 0], ['offen', 30]), none);
  assert.deepEqual(applied(['beworben', 0], ['kein_interesse', 0]), none, 'a wrong click corrected');
  assert.deepEqual(applied(['kein_interesse', 0]), none);
  assert.deepEqual(applied(['gespraech', 0]), none, 'the time is unknown, not now');
  assert.equal(applied(['beworben', 0], ['offen', 30], ['beworben', 1]).hours, '{0}', 'a new application gets a new time');
  assert.equal(applied(['beworben', 0], ['-', 30]).hours, '{30}', 'a relevance mark changes nothing');
});
