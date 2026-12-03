// Compares the radar with a job list from an agent-based search.
//
//   npm run compare:agent -- private/agent-search/2026-12-03.md
//
// The list may be CSV (titel;firma;ort;url;quelle), a Markdown table or any
// text with links. The report lands next to it as <name>.report.md. Both hold
// real postings, so the list must be inside private/ (not in the repository).
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { createScopeFilter } from '../src/lib/scope.js';
import { compareWithAgent, formatReport, parseAgentList } from './lib/agent-compare.mjs';
import { radarQuery } from './lib/stack.mjs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: npm run compare:agent -- private/agent-search/<list>');
  process.exit(2);
}
const rel = relative(resolve('private'), resolve(file));
if (rel.startsWith('..') || resolve(file) === resolve('private')) {
  throw new Error('the list holds real postings: put it inside private/ (e.g. private/agent-search/)');
}

const entries = parseAgentList(readFileSync(file, 'utf8'));
if (entries.length === 0) throw new Error(`${file}: no jobs found (expected CSV, a Markdown table or links)`);

const jobs = radarQuery(`
  SELECT j.id AS job_id, j.title, j.company, j.first_seen_at,
         array_agg(DISTINCT js.url) || array_agg(DISTINCT j.url) AS urls,
         array_agg(DISTINCT js.source_id) AS sources,
         e.outcome, e.rule_reasons
  FROM jobs j
  JOIN job_sources js ON js.job_id = j.id
  LEFT JOIN evaluations e ON e.job_id = j.id
  GROUP BY j.id, e.outcome, e.rule_reasons`);
const scope = JSON.parse(readFileSync('config/scope.json', 'utf8'));
const result = compareWithAgent(entries, jobs, createScopeFilter(scope));

const out = file.replace(/\.[^./\\]+$/, '') + '.report.md';
writeFileSync(out, formatReport(result, { listName: basename(file), date: new Date().toISOString().slice(0, 10) }));

const pct = (n) => `${Math.round((n / result.total) * 100)} %`;
console.log(`${result.total} jobs in the agent's list`);
console.log(`radar knows ${result.known} (${pct(result.known)}), would show ${result.shown} (${pct(result.shown)}), rules reject ${result.rejected}, not checked yet ${result.pending}`);
console.log(`missing ${result.missing}: ${JSON.stringify(result.missingByReason)}`);
console.log(`report: ${out}`);
