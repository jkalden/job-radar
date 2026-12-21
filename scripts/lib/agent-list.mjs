// Reads an agent search's list, compares it with the running radar and writes
// the report next to it. Shared by compare-agent.mjs and agent-import.mjs.
//
// The list may be CSV (titel;firma;ort;url;quelle, optional veroeffentlicht and
// passung), a Markdown table or any text with links. List and report
// (<name>.report.md) hold real postings, so both stay in private/ or data/private/.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import { createScopeFilter } from '../../src/lib/scope.js';
import { compareWithAgent, formatReport, foundByRadar, parseAgentList } from './agent-compare.mjs';
import { radarQuery } from './stack.mjs';

/** @returns { entries, jobs }: the list and every job of the radar, imported ones included */
export function compareListFile(file) {
  if (!['private', 'data/private'].some((dir) => resolve(file).startsWith(resolve(dir) + sep))) {
    throw new Error('the list holds real postings: put it inside private/ (e.g. private/agent-search/) or data/private/');
  }
  const entries = parseAgentList(readFileSync(file, 'utf8'));
  if (entries.length === 0) throw new Error(`${file}: no jobs found (expected CSV, a Markdown table or links)`);

  const jobs = radarQuery(`
    SELECT j.id AS job_id, j.title, j.company, j.dedupe_key, j.first_seen_at,
           length(btrim(j.description)) >= 300 AS has_text,
           j.gone_at IS NOT NULL OR e.closed_at IS NOT NULL AS closed,
           array_agg(DISTINCT js.url) || array_agg(DISTINCT j.url) AS urls,
           array_agg(DISTINCT js.source_id) AS sources,
           array_agg(js.source_job_id) FILTER (WHERE js.source_id = 'agent') AS agent_ids,
           e.outcome, e.rule_reasons
    FROM jobs j
    JOIN job_sources js ON js.job_id = j.id
    LEFT JOIN evaluations e ON e.job_id = j.id
    GROUP BY j.id, e.outcome, e.rule_reasons, e.closed_at`);
  const scope = JSON.parse(readFileSync('config/scope.json', 'utf8'));
  const result = compareWithAgent(entries, jobs.filter(foundByRadar), createScopeFilter(scope));

  const out = file.replace(/\.[^./\\]+$/, '') + '.report.md';
  writeFileSync(out, formatReport(result, { listName: basename(file), date: new Date().toISOString().slice(0, 10) }));

  const pct = (n) => `${Math.round((n / result.total) * 100)} %`;
  console.log(`${result.total} jobs in the agent's list`);
  console.log(`radar knows ${result.known} (${pct(result.known)}), would show ${result.shown} (${pct(result.shown)}), rules reject ${result.rejected}, not checked yet ${result.pending}`);
  console.log(`missing ${result.missing}: ${JSON.stringify(result.missingByReason)}`);
  console.log(`report: ${out}`);
  return { entries, jobs };
}
