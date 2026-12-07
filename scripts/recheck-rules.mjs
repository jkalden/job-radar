// Applies the current rules (config/criteria.json) again to jobs that only
// the rules have judged so far, e.g. after the criteria changed.
//
//   npm run rules:recheck              shows what would change
//   npm run rules:recheck -- --apply   writes the changes
//
// Jobs a model has scored, or tried to score, stay as they are: every job is
// scored by a model at most once, and their outcome is no longer a rule result.
import { readFileSync } from 'node:fs';
import { createRules } from '../src/lib/rules.js';
import { radarExecute, radarQuery } from './lib/stack.mjs';

const apply = process.argv.includes('--apply');
const check = createRules(JSON.parse(readFileSync('config/criteria.json', 'utf8')));

const jobs = radarQuery(`
  SELECT j.id AS job_id, j.title, j.company, j.location, j.remote_model, j.employment_type,
         j.salary_min, j.salary_max, j.salary_currency, j.salary_period, j.description, j.tags,
         e.outcome, e.rule_reasons
  FROM jobs j
  JOIN evaluations e ON e.job_id = j.id
  WHERE e.outcome IN ('rules_passed', 'rules_rejected')
    AND NOT EXISTS (SELECT 1 FROM evaluation_attempts a WHERE a.job_id = j.id)`);

const changes = [];
for (const job of jobs) {
  const { outcome, reasons } = check(job);
  if (outcome !== job.outcome || JSON.stringify(reasons) !== JSON.stringify(job.rule_reasons)) {
    changes.push({ job_id: Number(job.job_id), from: job.outcome, outcome, rule_reasons: reasons });
  }
}

const count = (list, key) => list.reduce((acc, c) => ({ ...acc, [c[key]]: (acc[c[key]] ?? 0) + 1 }), {});
const flips = changes.filter((c) => c.from !== c.outcome);
console.log(`checked ${jobs.length} jobs judged by rules only`);
console.log(`outcome changes: ${flips.length}`, JSON.stringify(count(flips.map((c) => ({ dir: `${c.from} -> ${c.outcome}` })), 'dir')));
console.log(`reasons changed only: ${changes.length - flips.length}`);
const newReasons = flips.flatMap((c) => c.rule_reasons.map((r) => r.rule));
if (newReasons.length) console.log('rules behind the new rejections:', JSON.stringify(count(newReasons.map((rule) => ({ rule })), 'rule')));

if (!apply) {
  if (changes.length) console.log('Nothing written. Run with -- --apply to save the changes.');
} else if (changes.length) {
  const payload = JSON.stringify(changes.map(({ job_id, outcome, rule_reasons }) => ({ job_id, outcome, rule_reasons })));
  if (payload.includes('$rows$')) throw new Error('delimiter inside the data');
  radarExecute(`
    UPDATE evaluations e
    SET outcome = r.outcome, rule_reasons = r.rule_reasons, evaluated_at = now()
    FROM jsonb_to_recordset($rows$${payload}$rows$::jsonb) AS r (job_id bigint, outcome text, rule_reasons jsonb)
    WHERE e.job_id = r.job_id
      AND e.outcome IN ('rules_passed', 'rules_rejected')
      AND NOT EXISTS (SELECT 1 FROM evaluation_attempts a WHERE a.job_id = e.job_id);`);
  console.log(`written: ${changes.length} evaluations`);
}
