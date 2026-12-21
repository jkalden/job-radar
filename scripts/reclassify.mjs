// Applies the current classify.js again to jobs a model has already scored,
// from the stored model answer: no new model call. Use it after a change to
// the Treffer / Prüffall / Ausschluss rules.
//
//   npm run reclassify              shows what would change
//   npm run reclassify -- --apply   writes the changes
//
// Result, exclusions, review points and hints are rewritten. A job whose fit
// would come out differently is left alone and listed, so an older answer
// format never changes a decision. With -- --keep-exclusions, a job whose
// exclusions would differ is left alone too (e.g. when ECB rates are missing).
// With -- --agent, only jobs the agent search rated (npm run agent:import).
import { readFileSync } from 'node:fs';
import { berlinDay, classify } from '../src/lib/classify.js';
import { parseEcbRates } from '../src/lib/fx.js';
import { radarExecute, radarQuery } from './lib/stack.mjs';

const apply = process.argv.includes('--apply');
const keepExclusions = process.argv.includes('--keep-exclusions');
const onlyAgent = process.argv.includes('--agent');
const criteria = JSON.parse(readFileSync('config/criteria.json', 'utf8'));
let rates = {};
try {
  const response = await fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml');
  if (response.ok) rates = parseEcbRates(await response.text());
} catch {
  console.log('ECB rates not available: jobs with a foreign-currency salary may be left alone.');
}

const rows = radarQuery(`
  SELECT j.id AS job_id, j.title, j.company, j.description, j.location, j.remote_model, j.employment_type,
         j.salary_min, j.salary_max, j.salary_currency, j.salary_period, j.agent_fit,
         j.posted_at, j.first_seen_at, e.scored_at,
         e.fit, e.result, e.exclusions, e.review_points, e.notes,
         (SELECT a.evaluation FROM evaluation_attempts a
          WHERE a.job_id = j.id AND a.model = e.decided_by_model AND a.evaluation IS NOT NULL
          ORDER BY a.id DESC LIMIT 1) AS answer
  FROM jobs j
  JOIN evaluations e ON e.job_id = j.id
  WHERE e.outcome = 'model_scored' AND e.result IS NOT NULL${onlyAgent ? ' AND j.agent_fit IS NOT NULL' : ''}`);

const same = (a, b) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
const changes = [];
const skipped = [];
for (const row of rows) {
  if (!row.answer) continue;
  // The deadline is judged on the scoring day, as it was then: a deadline that passed since never turns a job around here.
  const got = classify(row.answer, row, criteria, rates, { today: berlinDay(row.scored_at) ?? berlinDay() });
  if (got.fit !== row.fit || (keepExclusions && !same(got.exclusions, row.exclusions))) {
    skipped.push(`#${row.job_id} ${row.title}`);
    continue;
  }
  if (got.result !== row.result || !same(got.exclusions, row.exclusions) || !same(got.review_points, row.review_points) || !same(got.notes, row.notes)) {
    changes.push({ job_id: Number(row.job_id), from: row.result, result: got.result, exclusions: got.exclusions, review_points: got.review_points, notes: got.notes, title: row.title });
  }
}

console.log(`checked ${rows.length} model-scored jobs`);
for (const c of changes.filter((c) => c.from !== c.result)) console.log(`  ${c.from} -> ${c.result}: #${c.job_id} ${c.title}${c.exclusions.length ? ` (${c.exclusions.join(', ')})` : ''}`);
console.log(`result changes: ${changes.filter((c) => c.from !== c.result).length}, only questions or hints changed: ${changes.filter((c) => c.from === c.result).length}`);
if (skipped.length) console.log(`left alone (fit or exclusions would differ): ${skipped.length}\n  ${skipped.join('\n  ')}`);

if (!apply) {
  if (changes.length) console.log('Nothing written. Run with -- --apply to save the changes.');
} else if (changes.length) {
  const payload = JSON.stringify(changes.map(({ job_id, result, exclusions, review_points, notes }) => ({ job_id, result, exclusions, review_points, notes })));
  if (payload.includes('$rows$')) throw new Error('delimiter inside the data');
  radarExecute(`
    UPDATE evaluations e
    SET result = r.result,
        exclusions = ARRAY(SELECT jsonb_array_elements_text(r.exclusions)),
        review_points = ARRAY(SELECT jsonb_array_elements_text(r.review_points)),
        notes = ARRAY(SELECT jsonb_array_elements_text(r.notes))
    FROM jsonb_to_recordset($rows$${payload}$rows$::jsonb) AS r (job_id bigint, result text, exclusions jsonb, review_points jsonb, notes jsonb)
    WHERE e.job_id = r.job_id AND e.outcome = 'model_scored';`);
  console.log(`written: ${changes.length} evaluations`);
}
