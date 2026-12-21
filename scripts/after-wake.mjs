// Runs the radar's morning after Windows woke the PC, and after every other
// wake-up from sleep. Started by scripts/wake-radar.ps1, which keeps the PC
// awake until this script ends:
//
//   node scripts/after-wake.mjs [time of the last sleep, ISO]
//
// 1. Waits until Postgres answers and the Docker clock is right again (the WSL
//    clock can lag behind after a sleep).
// 2. Restarts n8n if the PC slept since n8n started, see needsRestart.
// 3. Mondays, once: npm run measure, before the weekly report at 7:45.
// 4. Waits until the digest is sent and no workflow is running (during the
//    day: until the catch-up round after the restart is done).
// The log goes to data/private/wake-radar.log.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { compose, n8nQuery, radarQuery } from './lib/stack.mjs';
import { needsRestart } from './lib/wake.mjs';

const MINUTE = 60_000;
const READY_LIMIT = 10 * MINUTE;
const TOTAL_LIMIT = 95 * MINUTE; // 06:55 to 08:30
const started = Date.now();

mkdirSync('data/private', { recursive: true });
function log(text) {
  const line = `${new Date().toLocaleString('sv-SE')} ${text}`;
  console.log(line);
  appendFileSync('data/private/wake-radar.log', `${line}\n`);
}

/** Polls until check() returns true; a throwing check counts as "not yet". */
async function waitFor(check, deadline, pause) {
  let last = 'not yet';
  while (Date.now() < deadline) {
    try {
      if (check()) return true;
      last = 'not yet';
    } catch (error) {
      last = error.message.split('\n')[0];
    }
    await sleep(pause);
  }
  log(`gave up waiting: ${last}`);
  return false;
}

const clockIsRight = () => {
  const [{ epoch }] = radarQuery('SELECT extract(epoch FROM clock_timestamp())::float8 AS epoch');
  return Math.abs(epoch * 1000 - Date.now()) < 10_000;
};

const morningDone = () => {
  const [{ sent }] = radarQuery(`SELECT EXISTS (
    SELECT 1 FROM notifications n, app_settings tz
    WHERE tz.key = 'timezone' AND n.kind = 'morning_digest'
      AND n.period_date = (now() AT TIME ZONE tz.value)::date) AS sent`);
  // Older rows can be leftovers of a crash, so only the last two hours count.
  const [{ busy }] = n8nQuery(`SELECT count(*)::int AS busy FROM execution_entity
    WHERE status IN ('new', 'running', 'waiting') AND "startedAt" > now() - interval '2 hours'`);
  return sent && busy === 0;
};

const lastSleepAt = process.argv[2] ?? '';
log(`start, last sleep: ${lastSleepAt || 'none'}`);

if (!await waitFor(clockIsRight, started + READY_LIMIT, 10_000)) {
  log('Docker, Postgres or the Docker clock is not ready, nothing done');
  process.exit(1);
}

const container = compose(['ps', '-q', 'n8n']).trim();
const n8nStartedAt = execFileSync('docker', ['inspect', '-f', '{{.State.StartedAt}}', container], { encoding: 'utf8' }).trim();
if (needsRestart(n8nStartedAt, lastSleepAt)) {
  compose(['restart', 'n8n']);
  log('n8n restarted');
} else {
  log('n8n started after the last sleep, no restart needed');
}

// Its file says it already ran today: a wake-up later on Monday leaves it alone.
if (new Date().getDay() === 1 && !existsSync(`data/private/bench/measure-${new Date().toISOString().slice(0, 10)}.md`)) {
  try {
    execFileSync(process.execPath, ['scripts/measure.mjs'], { stdio: 'ignore' });
    log('weekly measurement done');
  } catch (error) {
    log(`weekly measurement failed: ${error.message.split('\n')[0]}`);
  }
}

if (await waitFor(morningDone, started + TOTAL_LIMIT, MINUTE)) log('digest sent, all workflows finished');
