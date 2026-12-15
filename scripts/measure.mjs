// Weekly measurement (2026-12-15), run on the radar's PC:
//
//   npm run measure
//
// 1. Recall against the goldset gate (npm run recall: at least 24 of 33).
// 2. Recall against the agent job list in data/private/agent_ref.csv
//    (firma;titel;url;passung): how many with passung >= 6 the radar has as
//    Treffer or Prüffall. Target: all of them.
// 3. Precision from the candidate's verdicts on the job list ("relevant ja/nein"):
//    top 20 Treffer/Prüffälle of the last 7 days by fit, and all Prüffälle.
// The report holds real postings and goes to data/private/bench/. The numbers
// are stored in app_settings (last_measurement), where the weekly report reads them.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { compareWithAgent } from './lib/agent-compare.mjs';
import { splitCsvLine } from './lib/csv.mjs';
import { radarJobs, recommendedBy } from './lib/radar-jobs.mjs';
import { radarExecute, radarQuery } from './lib/stack.mjs';
import { createScopeFilter } from '../src/lib/scope.js';
import { DEFAULT_FIT_THRESHOLD } from '../src/lib/scoring-schema.js';

const date = new Date().toISOString().slice(0, 10);
const threshold = JSON.parse(readFileSync('config/criteria.json', 'utf8')).fit_threshold ?? DEFAULT_FIT_THRESHOLD;
const scope = createScopeFilter(JSON.parse(readFileSync('config/scope.json', 'utf8')));
const recommended = recommendedBy(threshold);
const summary = { date };
const lines = [`# Wöchentliche Messung (${date})`, ''];

// 1. Goldset gate, by the recall script itself.
const recall = execFileSync(process.execPath, ['scripts/recall.mjs'], { encoding: 'utf8' });
const gate = /gesamt: \*\*(\d+) von (\d+)\*\*/.exec(recall);
if (gate) summary.gold = { hits: Number(gate[1]), total: Number(gate[2]), target: 24 };
lines.push('## Goldset', '', recall.trim(), '');

// 2. Agent job list.
const refFile = 'data/private/agent_ref.csv';
if (existsSync(refFile)) {
  const rows = readFileSync(refFile, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const header = splitCsvLine(rows[0], ';').map((h) => h.trim().toLowerCase());
  const col = (name) => header.indexOf(name);
  if (['firma', 'titel', 'url', 'passung'].some((name) => col(name) < 0)) throw new Error(`${refFile}: expected the columns firma;titel;url;passung`);
  const entries = rows.slice(1).map((l) => splitCsvLine(l, ';')).map((c) => ({
    company: c[col('firma')] ?? '', title: c[col('titel')] ?? '', url: c[col('url')] ?? '', fit: Number(String(c[col('passung')] ?? '').replace(',', '.')),
  })).filter((e) => e.fit >= 6);
  const result = compareWithAgent(entries, radarJobs(), scope);
  const hits = result.rows.filter((r) => recommended(r.job));
  summary.agent = { hits: hits.length, total: entries.length };
  lines.push('## Agentenliste (Passung ≥ 6)', '', `- als Treffer oder Prüffall: **${hits.length} von ${entries.length}**`, '',
    '| Firma | Titel | Radar |', '|---|---|---|',
    ...result.rows.map((r) => `| ${r.entry.company} | ${r.entry.title.replace(/\|/g, '/')} | ${r.job ? (recommended(r.job) ? `empfohlen (Fit ${r.job.fit})` : `bekannt: ${r.job.result ?? r.job.outcome}${r.job.fit ? `, Fit ${r.job.fit}` : ''}`) : `fehlt (${r.reason})`} |`), '');
} else {
  lines.push(`## Agentenliste`, '', `- ${refFile} fehlt: übersprungen.`, '');
}

// 3. Precision from the verdicts on the job list.
const [precision] = radarQuery(`
  WITH postings AS (
    SELECT DISTINCT ON (COALESCE(j.posting_key, j.id::text)) j.relevance, e.result, e.fit, j.first_seen_at
    FROM jobs j JOIN evaluations e ON e.job_id = j.id
    WHERE e.outcome = 'model_scored' AND e.result IN ('treffer', 'prueffall') AND e.closed_at IS NULL
    ORDER BY COALESCE(j.posting_key, j.id::text), e.fit DESC
  ), top AS (
    SELECT * FROM postings WHERE first_seen_at > now() - interval '7 days' ORDER BY fit DESC, first_seen_at DESC LIMIT 20
  )
  SELECT (SELECT count(*) FROM top)::integer AS top_total,
         (SELECT count(*) FROM top WHERE relevance IS NOT NULL)::integer AS top_marked,
         (SELECT count(*) FROM top WHERE relevance = 'ja')::integer AS top_relevant,
         (SELECT count(*) FROM postings WHERE result = 'prueffall' AND relevance IS NOT NULL)::integer AS review_marked,
         (SELECT count(*) FROM postings WHERE result = 'prueffall' AND relevance = 'ja')::integer AS review_relevant`);
summary.precision = precision;
const pct = (a, b) => (b > 0 ? `${Math.round((100 * a) / b)} %` : 'noch nichts markiert');
lines.push('## Präzision (deine Markierungen in der Stellenliste)', '',
  `- Top 20 der letzten 7 Tage: ${precision.top_relevant} von ${precision.top_marked} markierten relevant (${pct(precision.top_relevant, precision.top_marked)}; Ziel ≥ 50 %), ${precision.top_total - precision.top_marked} noch nicht markiert`,
  `- alle Prüffälle: ${precision.review_relevant} von ${precision.review_marked} markierten relevant (${pct(precision.review_relevant, precision.review_marked)})`, '');

mkdirSync('data/private/bench', { recursive: true });
const out = `data/private/bench/measure-${date}.md`;
writeFileSync(out, `${lines.join('\n')}\n`);
const value = JSON.stringify(summary).replaceAll("'", "''");
radarExecute(`INSERT INTO app_settings (key, value, updated_at) VALUES ('last_measurement', '${value}', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;`);
console.log(JSON.stringify(summary));
console.log(`report: ${out}`);
