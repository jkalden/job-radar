// Weekly measurement (2026-12-15), run on the radar's PC:
//
//   npm run measure
//
// 1. Recall against the goldset gate (npm run recall: at least 20 of 33).
// 2. Recall against the agent job list in data/private/agent_ref.csv
//    (firma;titel;url;passung): how many with passung >= 6 the radar has as
//    Treffer or Prüffall. Only postings that are still open count: those also
//    in data/private/agent_offen.csv (same format, after every agent run).
//    Postings the radar only has from npm run agent:import do not count.
//    Without that file the number covers the whole list and says so.
// 3. Precision from the relevance marks (npm run relevance; the job list):
//    top 20 open Treffer/Prüffälle of the last 7 days by fit, and all open
//    Prüffälle, each with the share marked by the agent list, by hand, and
//    still open; more than 20 % open makes the number provisional.
// 4. Reporting speed of last week (addendum 8): the SQL function
//    posting_speed and src/lib/speed.js, exactly as in the weekly report.
// The report holds real postings and goes to data/private/bench/. The numbers
// go to measurement_history (one row per day) and app_settings
// (last_measurement, with the last 8 days), where the weekly report reads them.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { compareWithAgent, foundByRadar } from './lib/agent-compare.mjs';
import { createRefMatcher, csvRecords, precisionOf } from './lib/relevance.mjs';
import { radarJobs, recommendedBy } from './lib/radar-jobs.mjs';
import { radarExecute, radarQuery } from './lib/stack.mjs';
import { createScopeFilter } from '../src/lib/scope.js';
import { SPEED_TITLE, speedLines, summarizeSpeed } from '../src/lib/speed.js';
import { DEFAULT_FIT_THRESHOLD } from '../src/lib/scoring-schema.js';

const date = new Date().toISOString().slice(0, 10);
const threshold = JSON.parse(readFileSync('config/criteria.json', 'utf8')).fit_threshold ?? DEFAULT_FIT_THRESHOLD;
const scope = createScopeFilter(JSON.parse(readFileSync('config/scope.json', 'utf8')));
const recommended = recommendedBy(threshold);
const summary = { date };
const lines = [`# Wöchentliche Messung (${date})`, ''];

// 1. Goldset gate, by the recall script itself.
const recall = execFileSync(process.execPath, ['scripts/recall.mjs'], { encoding: 'utf8' });
const gate = /gesamt: \*\*(\d+) von (\d+)\*\* \(Gate: (\d+)/.exec(recall);
const shown = /Anzeige öffnen“ gemeldet[^:]*: (\d+)/.exec(recall);
if (gate) summary.gold = { hits: Number(gate[1]), total: Number(gate[2]), target: Number(gate[3]), shown: Number(shown?.[1] ?? 0) };
lines.push('## Goldset', '', recall.trim(), '');

// 2. Agent job list, only postings that are still open.
const refFile = 'data/private/agent_ref.csv';
const openFile = 'data/private/agent_offen.csv';
const COLUMNS = ['firma', 'titel', 'url', 'passung'];
if (existsSync(refFile)) {
  let refs = csvRecords(readFileSync(refFile, 'utf8'), COLUMNS)
    .filter((r) => Number(String(r.passung).replace(',', '.')) >= 6);
  const all = refs.length;
  const onlyOpen = existsSync(openFile);
  if (onlyOpen) {
    const isOpen = createRefMatcher(csvRecords(readFileSync(openFile, 'utf8'), COLUMNS));
    refs = refs.filter((r) => isOpen({ company: r.firma, title: r.titel, urls: [r.url] }));
  }
  const entries = refs.map((r) => ({ company: r.firma, title: r.titel, url: r.url, fit: Number(String(r.passung).replace(',', '.')) }));
  const result = compareWithAgent(entries, radarJobs().filter(foundByRadar), scope);
  const hits = result.rows.filter((r) => recommended(r.job));
  summary.agent = { hits: hits.length, total: entries.length, only_open: onlyOpen, listed: all };
  const basis = onlyOpen ? `nur noch offene Stellen (${entries.length} von ${all} laut ${openFile})` : `alle Stellen der Liste: ${openFile} fehlt, geschlossene zählen mit`;
  lines.push('## Agentenliste (Passung ≥ 6)', '', `- als Treffer oder Prüffall: **${hits.length} von ${entries.length}**; gezählt: ${basis}`, '',
    '| Firma | Titel | Radar |', '|---|---|---|',
    ...result.rows.map((r) => `| ${r.entry.company} | ${r.entry.title.replace(/\|/g, '/')} | ${r.job ? (recommended(r.job) ? `empfohlen (Fit ${r.job.fit})` : `bekannt: ${r.job.result ?? r.job.outcome}${r.job.fit ? `, Fit ${r.job.fit}` : ''}`) : `fehlt (${r.reason})`} |`), '');
} else {
  lines.push(`## Agentenliste`, '', `- ${refFile} fehlt: übersprungen.`, '');
}

// 3. Precision from the relevance marks: open Treffer and Prüffälle, one row per posting.
const postings = radarQuery(`
  SELECT DISTINCT ON (COALESCE(j.posting_key, j.id::text))
         e.result, e.fit, j.first_seen_at > now() - interval '7 days' AS recent,
         (SELECT x.relevance FROM jobs x WHERE COALESCE(x.posting_key, x.id::text) = COALESCE(j.posting_key, j.id::text)
            AND x.relevance IS NOT NULL ORDER BY x.relevance_at DESC LIMIT 1) AS relevance,
         (SELECT x.relevance_source FROM jobs x WHERE COALESCE(x.posting_key, x.id::text) = COALESCE(j.posting_key, j.id::text)
            AND x.relevance IS NOT NULL ORDER BY x.relevance_at DESC LIMIT 1) AS source,
         j.first_seen_at
  FROM jobs j JOIN evaluations e ON e.job_id = j.id
  WHERE e.outcome = 'model_scored' AND e.result IN ('treffer', 'prueffall') AND e.closed_at IS NULL AND j.gone_at IS NULL
  ORDER BY COALESCE(j.posting_key, j.id::text), e.fit DESC, j.id`);
const top = postings.filter((p) => p.recent).sort((x, y) => y.fit - x.fit || String(y.first_seen_at).localeCompare(String(x.first_seen_at))).slice(0, 20);
summary.precision = { top: precisionOf(top), review: precisionOf(postings.filter((p) => p.result === 'prueffall')) };
const describe = (p) => p.precision == null
  ? `noch nichts markiert (${p.total} Stellen)`
  : `${p.relevant} von ${p.marked} relevant (${Math.round(100 * p.precision)} %)${p.provisional ? ', vorläufig' : ''}; markiert: ${p.agent} aus der Agentenliste, ${p.jens} von dir, ${p.open} offen`;
lines.push('## Präzision', '',
  `- Top 20 der letzten 7 Tage: ${describe(summary.precision.top)} (Ziel ≥ 50 %)`,
  `- alle Prüffälle: ${describe(summary.precision.review)}`,
  '- Vorläufig heißt: mehr als 20 % der Stellen sind noch nicht markiert (npm run relevance -- prefill, dann die Datei zu_bewerten_*.csv).', '');

// 4. Reporting speed of the week the last weekly report covers (Monday to Sunday).
const lastWeek = `(date_trunc('week', now() AT TIME ZONE (SELECT value FROM app_settings WHERE key = 'timezone'))::date - 7)`;
const speedWeek = radarQuery(`SELECT to_char(${lastWeek}, 'DD.MM.') || '–' || to_char(${lastWeek} + 6, 'DD.MM.YYYY') AS label`)[0].label;
const speed = speedLines(summarizeSpeed(radarQuery(`SELECT * FROM posting_speed(${lastWeek})`)));
lines.push(`## ${SPEED_TITLE}`, '', `Woche ${speedWeek}, dieselben Zahlen wie im Wochenbericht.`, '', ...speed, '');

// 5. History: one row per day; the weekly report shows the last 8.
const json = (value) => JSON.stringify(value).replaceAll("'", "''");
radarExecute(`INSERT INTO measurement_history (measured_on, measurement, updated_at) VALUES ('${date}', '${json(summary)}'::jsonb, now())
  ON CONFLICT (measured_on) DO UPDATE SET measurement = EXCLUDED.measurement, updated_at = EXCLUDED.updated_at;`);
summary.history = radarQuery(`SELECT to_char(measured_on, 'DD.MM.') AS day, measurement FROM measurement_history ORDER BY measured_on DESC LIMIT 8`).reverse()
  .map(({ day, measurement: m }) => ({ day, gold: m.gold ?? null, agent: m.agent ?? null, top: m.precision?.top?.precision ?? null, review: m.precision?.review?.precision ?? null }));

mkdirSync('data/private/bench', { recursive: true });
const out = `data/private/bench/measure-${date}.md`;
writeFileSync(out, `${lines.join('\n')}\n`);
radarExecute(`INSERT INTO app_settings (key, value, updated_at) VALUES ('last_measurement', '${json(summary)}', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;`);
console.log(JSON.stringify(summary));
console.log(`${SPEED_TITLE}, Woche ${speedWeek}:\n${speed.join('\n')}`);
console.log(`report: ${out}`);
