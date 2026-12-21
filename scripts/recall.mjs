// Recall of the radar against the reference jobs of the private goldset.
//
//   npm run recall                                   data/private/goldset_v2.json
//   npm run recall -- data/private/goldset_v3.json
//
// A reference job (referenz_0712) counts as found when the radar knows it and
// the morning digest would show it: a Treffer or Prüffall that is still open. Two numbers:
//   overall      what you get day to day
//   discovered   without jobs the radar only knows through employers taken
//                over from the goldset: the fair comparison with the agent runs
// Breadth: hits by type of the reference link (job alerts, own career pages,
// ATS/BA). Shown as "Anzeige öffnen": title-only postings the digest lists
// without a recommendation; they do not count for the gate. Closed: goldset
// jobs that were closed when checked, but the radar would still recommend. The report holds real postings and goes to
// data/private/bench/; only the numbers are printed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { compareWithAgent, foundByRadar } from './lib/agent-compare.mjs';
import { normalizeCompany } from '../src/lib/dedupe-key.js';
import { createScopeFilter } from '../src/lib/scope.js';
import { DEFAULT_FIT_THRESHOLD } from '../src/lib/scoring-schema.js';
import { radarJobs, recommendedBy } from './lib/radar-jobs.mjs';
import { radarQuery } from './lib/stack.mjs';

const file = process.argv[2] ?? 'data/private/goldset_v2.json';
const threshold = JSON.parse(readFileSync('config/criteria.json', 'utf8')).fit_threshold ?? DEFAULT_FIT_THRESHOLD;
const gold = JSON.parse(readFileSync(file, 'utf8')).stellen;
const scope = createScopeFilter(JSON.parse(readFileSync('config/scope.json', 'utf8')));

const jobs = radarJobs();
// Hits must come from the radar's own sources, not from the imported agent list.
const ownJobs = jobs.filter(foundByRadar);

// Employers whose own job list the radar read successfully: a reference job
// missing there is no longer open by the employer's list (detail pages can
// outlive a closing) and leaves the denominator. Only lists the radar has
// actually read jobs from count, so a misread page never hides a miss.
const watched = new Set(radarQuery(`
  SELECT c.name_key FROM companies c
  WHERE c.status = 'active' AND c.last_success_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM job_sources js WHERE js.source_id = 'watchlist'
                AND (js.source_job_id LIKE 'careers:' || c.id || ':%' OR js.source_job_id LIKE c.ats || ':' || c.ats_slug || ':%'))`).map((c) => c.name_key));
const entry = (s) => ({ title: s.titel, company: s.firma.replace(/\s*\([^)]*\)\s*/g, ' ').trim(), url: s.url, gold: s });
// Gate lowered from 24 on 17.12.: 8 reference jobs came only by mail before the
// alerts existed and 2 sit on pages the radar cannot read (PLAN.md, addendum 6).
const GATE = 20;
const recommended = recommendedBy(threshold);
const onlyShown = (job) => !!job && !job.gone && !job.closed && job.result === 'anzeige_oeffnen';
const kind = (url) => {
  const host = /^https?:\/\/([^/]+)/.exec(url ?? '')?.[1] ?? '';
  if (/linkedin|stepstone/.test(host)) return 'Alert (LinkedIn/StepStone)';
  if (/arbeitsagentur|jobexport|personio|greenhouse|ashbyhq|recruitee|workday|zohorecruit|join\.com|breezy/.test(host)) return 'ATS/BA';
  return 'Karriereseite';
};

const reference = gold.filter((s) => s.referenz_0712);
const refRows = compareWithAgent(reference.map(entry), ownJobs, scope).rows;
const notListed = refRows.filter((r) => !r.job && watched.has(normalizeCompany(r.entry.company)));
const denominator = reference.length - notListed.length;
const hits = refRows.filter((r) => recommended(r.job));
const shown = refRows.filter((r) => onlyShown(r.job));
const discovered = hits.filter((r) => !r.job.seed_only);
const byKind = {};
for (const r of refRows) {
  const k = kind(r.entry.url);
  byKind[k] ??= { total: 0, found: 0 };
  byKind[k].total += 1;
  if (recommended(r.job)) byKind[k].found += 1;
}
const closedRows = compareWithAgent(gold.filter((s) => s.status === 'geschlossen').map(entry), jobs, scope).rows;
const falseOpen = closedRows.filter((r) => recommended(r.job));

const status = (r) => {
  if (!r.job) return notListed.includes(r) ? 'nicht in der Stellenliste des Arbeitgebers (zählt nicht mit)' : `fehlt (${r.reason})`;
  if (recommended(r.job)) return `empfohlen (Fit ${r.job.fit}${r.job.seed_only ? ', nur über Startliste' : ''})`;
  if (onlyShown(r.job)) return `Anzeige öffnen (Fit ${r.job.fit})`;
  if (r.job.gone || r.job.closed) return 'bekannt, geschlossen';
  if (r.job.outcome === 'rules_rejected') return `Regel: ${(r.job.rule_reasons ?? []).map((x) => x.rule).join(', ')}`;
  if ((r.job.exclusions ?? []).length) return `Ausschluss: ${r.job.exclusions.join(', ')}`;
  if (r.job.outcome === 'model_scored') return `Fit ${r.job.fit} unter ${threshold}`;
  return `bekannt, ${r.job.outcome ?? 'ungeprüft'}`;
};
const date = new Date().toISOString().slice(0, 10);
const lines = [
  `# Recall gegen ${file.split('/').pop()} (${date})`, '',
  `- gesamt: **${hits.length} von ${denominator}** (Gate: ${GATE} von 33; ${notListed.length} Referenzstellen stehen nicht mehr in der Liste ihres Arbeitgebers)`,
  `- zusätzlich als „Anzeige öffnen“ gemeldet (zählt nicht fürs Gate): ${shown.length}`,
  `- ohne Arbeitgeber aus der Startliste: ${discovered.length} von ${denominator}`,
  `- Breite: ${Object.entries(byKind).map(([k, v]) => `${k} ${v.found}/${v.total}`).join(', ')}`,
  `- geschlossen, aber empfohlen: ${falseOpen.length}${falseOpen.length ? ` (${falseOpen.map((r) => r.entry.company).join(', ')})` : ''}`,
  '', '| id | Firma | Titel | Typ | Radar |', '|---|---|---|---|---|',
  ...refRows.map((r) => `| ${r.entry.gold.id} | ${r.entry.company} | ${r.entry.title.replace(/\|/g, '/')} | ${kind(r.entry.url)} | ${status(r)} |`),
];
mkdirSync('data/private/bench', { recursive: true });
const out = `data/private/bench/recall-${date}.md`;
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(lines.slice(2, 7).join('\n'));
console.log(`report: ${out}`);
