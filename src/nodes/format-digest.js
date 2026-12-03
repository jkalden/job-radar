// Code node "Format digest". Mode: Run Once for All Items.
//
// Input:  one item per job to report (db/queries/digest-jobs.sql). The query
//         node must have "Always Output Data" on, so this node also runs on
//         a day without jobs.
// Needs:  a node named "Digest due" (db/queries/digest-due.sql).
// Output: one item per Telegram message: { text }.
import { formatDigest } from '../lib/telegram.js';

export function run() {
  const dateLabel = $('Digest due').first().json.digest_date_label;
  const jobs = $input
    .all()
    .map((item) => item.json)
    .filter((job) => job.job_id != null);
  // digest-jobs.sql adds the number of all candidates to every row.
  const total = jobs.length > 0 ? Number(jobs[0].total_candidates) : 0;
  return formatDigest({ dateLabel, jobs, total }).map((text) => ({ json: { text } }));
}
