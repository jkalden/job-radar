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

/** Runs `steps` after inserting jobs (one object of overrides each) that all qualify for a draft; returns the last line. */
function drafts(jobs, ...steps) {
  const rows = jobs.map((job, i) => {
    const j = { key: `k${i + 1}`, fit: 7, result: 'treffer', chars: 400, scored: `now() - interval '${i + 1} minutes'`, injection: 'false', ...job };
    return `INSERT INTO jobs (id, title, company, url, dedupe_key, first_source_id, posting_key, description, gone_at, application_status, application_status_at) OVERRIDING SYSTEM VALUE
        VALUES (${i + 1}, 'AI Engineer', 'Musterwerk', 'https://example.com/${i + 1}', 'd${i + 1}', 'feed', '${j.key}', repeat('x', ${j.chars}), ${j.gone ?? 'NULL'}, ${j.status ? `'${j.status}', now()` : 'NULL, NULL'});
      INSERT INTO evaluations (job_id, outcome, fit, result, scored_at, injection_suspected, application_deadline, closed_at)
        VALUES (${i + 1}, 'model_scored', ${j.fit}, '${j.result}', ${j.scored}, ${j.injection}, ${j.deadline ?? 'NULL'}, ${j.closed ?? 'NULL'});`;
  });
  return psql(`BEGIN;\nSET search_path = public;\n${rows.join('\n')}\n${steps.join('\n')}\nROLLBACK;`).split('\n').at(-1);
}
const claim = (perDay = 6, budget = 30) => `SELECT 'claimed ' || COALESCE(string_agg(c::text, ',' ORDER BY c), '-') FROM claim_drafts(7, ${perDay}, ${budget}) c;`;
const save = (id, status) => run('save-draft.sql', JSON.stringify({ job_id: id, status, draft: status === 'ready' ? { language: 'de' } : null, model: 'm', cost_usd: 0.05, problems: [] }));

test('claim_drafts: only a new, open Treffer with text, fit 7 and no status gets a draft', { skip }, () => {
  assert.equal(drafts([{}, { fit: 6 }, { result: 'prueffall' }, { chars: 299 }, { gone: 'now()' }, { closed: 'now()' }, { status: 'kein_interesse' },
    { injection: 'true' }, { deadline: 'current_date - 2' }, { deadline: 'current_date + 2' }, { scored: "now() - interval '49 hours'" }], claim(20)), 'claimed 1,10');
  assert.equal(drafts([{}], claim(6, 0)), 'claimed -', 'budget used up');
});

test('claim_drafts: a posting never gets two drafts, under no variant', { skip }, () => {
  assert.equal(drafts([{ key: 'same' }, { key: 'same', fit: 9 }], claim()), 'claimed 2', 'one per posting, the best-rated variant');
  assert.equal(drafts([{ key: 'same' }, { key: 'same' }], claim(), claim()), 'claimed -', 'an overlapping run finds it claimed');
  assert.equal(drafts([{ key: 'same' }, { key: 'same' }], claim(), save(1, 'ready'), claim()), 'claimed -');
  assert.equal(drafts([{}], claim(), save(1, 'declined'), claim()), 'claimed -');
  assert.equal(drafts([{ key: 'same' }, { key: 'same', status: 'beworben', fit: 6 }], claim()), 'claimed -', 'the status of a variant counts');
  assert.equal(drafts([{ key: 'same' }, { key: 'same', injection: 'true', fit: 6 }], claim()), 'claimed -', 'and so does the suspicion');
});

test('claim_drafts: at most so many a day, newest first; a failed one is tried three times', { skip }, () => {
  const eight = Array.from({ length: 8 }, () => ({}));
  assert.equal(drafts(eight, claim()), 'claimed 1,2,3,4,5,6');
  assert.equal(drafts(eight, claim(), save(1, 'ready'), claim()), 'claimed -', 'the day is used up');
  assert.equal(drafts(eight, claim(), "UPDATE application_drafts SET claimed_at = now() - interval '1 day';", claim()), 'claimed 1,2,3,4,5,6', 'stuck since yesterday: tried again before the older ones');
  const failed = [claim(), save(1, 'failed')];
  assert.equal(drafts([{}], ...failed, claim()), 'claimed 1');
  assert.equal(drafts([{}], ...failed, ...failed, ...failed, claim()), 'claimed -');
});

test('save-draft and draft-page: cost booked once, the draft found under every variant', { skip }, () => {
  const two = [{ key: 'same' }, { key: 'same', fit: 6 }];
  assert.equal(drafts(two, claim(), save(1, 'ready'), "SELECT purpose, cost_usd::float, found, job_id FROM api_costs;"), 'application_draft|0.05|1|1');
  assert.match(drafts(two, claim(), save(1, 'ready'), run('draft-page.sql', '2')), /\|ready\|\{"language": "de"\}\|secret$/);
  assert.equal(drafts(two, claim(), save(1, 'ready'), save(1, 'failed'), 'SELECT status FROM application_drafts;'), 'ready', 'a late answer changes nothing');
  const week = psql("SELECT date_trunc('week', now() AT TIME ZONE 'Europe/Berlin')::date");
  assert.match(drafts(two, claim(), save(1, 'ready'), "INSERT INTO app_settings (key, value) VALUES ('market_start', '2026-11-30') ON CONFLICT DO NOTHING;", run('weekly-report.sql', week)), /\{"written" : 1, "calls" : 1, "usd" : 0\.05\d*\}/);
});

test('switch to an ATS: two career pages pointing to the same feed do not break the run', { skip }, () => {
  const feed = 'https://acme.teamtailor.com/jobs.rss';
  const company = (name) => `INSERT INTO companies (name, name_key, status, ats, feed_url, origin) VALUES ('${name}', '${name}', 'active', 'careers', 'https://${name}.example/jobs', 'seed');`;
  const pages = `(SELECT jsonb_agg(jsonb_build_object('company_id', id, 'ats', 'teamtailor', 'slug', 'acme', 'feed_url', '${feed}')) FROM companies)`;
  const out = psql(`BEGIN;
SET search_path = public;
${company('one')}
${company('two')}
SELECT ${pages}::text AS rows \\gset
${read('db/queries/switch-to-ats.sql').trim().replace(/;$/, '')} \\bind :rows \\g
SELECT count(*) FROM companies WHERE ats = 'teamtailor';
ROLLBACK;`);
  assert.deepEqual(out.split('\n'), ['1', '1']);
});
