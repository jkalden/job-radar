// Code node "Posting keys". Mode: Run Once for All Items.
//
// Input:  jobs without a posting key ({ job_id, company, title }).
// Output: one item { rows: [{ job_id, posting_key }] } for "Save posting keys";
//         posting_key is null when company or title is missing.
import { postingKey } from '../lib/posting-key.js';

export function run() {
  const rows = $input
    .all()
    .map((item) => item.json)
    .filter((job) => job.job_id != null)
    .map((job) => ({ job_id: Number(job.job_id), posting_key: postingKey(job.company, job.title) ?? `job:${job.job_id}` }));
  return [{ json: { rows } }];
}
