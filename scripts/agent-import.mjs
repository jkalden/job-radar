// Takes the lists of the agent search over into the running radar (plan
// addendum 8). Without a file it picks up every list in data/private that is
// new or changed since its last successful import (scripts/lib/agent-pickup.mjs);
// the Windows task "Job-Radar agent pickup" calls it hourly at minute 50:
//
//   npm run agent:import                                   new lists only
//   npm run agent:import -- private/agent-search/2026-12-20.csv
//
// Per list: first the comparison report (compare:agent), then every posting the
// radar can store. The text comes from the employer's own page or ATS, read
// once per posting; job boards are never requested. The next round (04, 09,
// 13) checks, scores and reports the new jobs like any other. Last, employers
// whose own job list the radar can read join the watchlist (origin 'agent').
// The same list twice changes nothing. A picked-up list writes a row in runs (source
// 'agent'), so a failed import shows in the morning digest.
import { execFileSync } from 'node:child_process';
import { hostOf } from '../src/lib/canonical-url.js';
import { employersToWatch, importRow, importSql, planImport, readEmployerPage } from './lib/agent-import.mjs';
import { compareListFile } from './lib/agent-list.mjs';
import { listFiles, pendingLists, readMarker, writeMarker } from './lib/agent-pickup.mjs';
import { radarExecute } from './lib/stack.mjs';
import { checkFeeds, notWatched, saveCompanies } from './lib/watchlist.mjs';

/** Imports one list; returns { entries, new } */
async function importList(file) {
  const { entries, jobs } = compareListFile(file);

  const plan = planImport(entries, jobs);
  const rows = [];
  const robots = new Map();
  const problems = {};
  // Every request this import makes goes through here, so the hosts below are all it contacted.
  const requested = {};
  const fetchPage = async (url, options) => {
    requested[hostOf(url)] = (requested[hostOf(url)] ?? 0) + 1;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return fetch(url, options);
  };
  for (const row of plan) {
    if (row.action !== 'store' && row.action !== 'again') continue;
    const page = row.action === 'store' && row.page ? await readEmployerPage(row.page, row.company, fetchPage, robots) : null;
    const imported = importRow(row, page);
    for (const problem of imported.page?.problems ?? []) problems[problem] = (problems[problem] ?? 0) + 1;
    rows.push(imported);
}
const saved = JSON.parse(radarExecute(importSql(rows)).trim());

const count = (action) => plan.filter((row) => row.action === action).length;
const read = rows.filter((row) => row.page);
console.log(`imported: ${saved.new} new, ${saved.known} known to the radar (${count('again')} from an earlier import)`);
console.log(`left out: ${count('closed')} closed, ${count('duplicate')} twice in the list, ${count('incomplete')} without title, company or link`);
console.log(`employer pages: ${read.length} tried, ${read.filter((row) => row.page.found).length} with text, problems ${JSON.stringify(problems)}`);
console.log(`hosts contacted: ${JSON.stringify(requested)}`);

// Postings a model already rated below the threshold: a high agent rating lifts them to "Anzeige öffnen".
execFileSync(process.execPath, ['scripts/reclassify.mjs', '--agent', '--keep-exclusions', '--apply'], { stdio: 'inherit' });

const employers = await checkFeeds(notWatched(employersToWatch(entries)));
const { added, updated } = saveCompanies(employers.filter(({ problem }) => !problem).map(({ row }) => row));
console.log(`watchlist: ${employers.length} employers not watched yet, ${added + updated} added`);
for (const { row, problem } of employers) if (problem) console.log(`  not added: ${row.feed_url} (${problem.slice(0, 80)})`);
return { entries: entries.length, new: saved.new };
}

const TUPLES = '\\pset format unaligned\n\\pset tuples_only on\n';
const quote = (text) => `'${String(text).replace(/'/g, "''")}'`;

if (process.argv[2]) {
  await importList(process.argv[2]);
} else {
  const imported = readMarker();
  const pending = pendingLists(listFiles(), imported);
  if (pending.length === 0) console.log(`${new Date().toLocaleString('sv-SE')} no new list of the agent search`);
  for (const { path, hash } of pending) {
    console.log(`${new Date().toLocaleString('sv-SE')} importing ${path}`);
    // Like start-run.sql: a run still "running" after an hour never finished.
    const runId = radarExecute(`${TUPLES}UPDATE runs SET status = 'failed', finished_at = now(), error = 'never finished'
      WHERE source_id = 'agent' AND status = 'running' AND started_at < now() - interval '1 hour';
      INSERT INTO runs (source_id) VALUES ('agent') RETURNING id;`).trim();
    try {
      const result = await importList(path);
      radarExecute(`UPDATE runs SET status = 'success', finished_at = now(), items_fetched = ${result.entries}, jobs_new = ${Number(result.new)}
        WHERE id = ${Number(runId)};`);
      // Only now the list counts as imported: an abort before this imports it again, which changes nothing.
      imported[path] = hash;
      writeMarker(imported);
    } catch (error) {
      console.error(error);
      radarExecute(`UPDATE runs SET status = 'failed', finished_at = now(), error = left(${quote(error.message.includes(path) ? error.message : `${path}: ${error.message}`)}, 2000)
        WHERE id = ${Number(runId)};`);
      process.exitCode = 1;
    }
  }
}
