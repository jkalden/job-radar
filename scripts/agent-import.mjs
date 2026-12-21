// Takes the list of the agent search over into the running radar. The agent
// search calls it itself as its last step, every day (plan addendum 8):
//
//   npm run agent:import -- private/agent-search/2026-12-20.csv
//
// First the comparison report (compare:agent), then every posting the radar can
// store. The text comes from the employer's own page or ATS, read once per
// posting; job boards are never requested. The next round (04, 09, 13) checks,
// scores and reports the new jobs like any other. The same list twice changes nothing.
import { execFileSync } from 'node:child_process';
import { hostOf } from '../src/lib/canonical-url.js';
import { importRow, importSql, planImport, readEmployerPage } from './lib/agent-import.mjs';
import { compareListFile } from './lib/agent-list.mjs';
import { radarExecute } from './lib/stack.mjs';

if (!process.argv[2]) {
  console.error('Usage: npm run agent:import -- private/agent-search/<list>.csv');
  process.exit(2);
}
const { entries, jobs } = compareListFile(process.argv[2]);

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
