// Code node "Apply rules". Mode: Run Once for All Items.
//
// Input:  one item per job that has no evaluation yet (db/queries/jobs-to-evaluate.sql).
// Needs:  a node named "Criteria config" ("Extract from File", JSON) whose first
//         item holds config/criteria.json under `data`.
// Output: one item per job: { job_id, outcome, rule_reasons }.
import { createRules } from '../lib/rules.js';

export function run() {
  const check = createRules($('Criteria config').first().json.data);
  return $input
    .all()
    .filter((item) => item.json.job_id != null) // "Always Output Data" sends one empty item when there are no jobs
    .map((item) => {
      const { outcome, reasons } = check(item.json);
      return { json: { job_id: item.json.job_id, outcome, rule_reasons: reasons } };
    });
}
