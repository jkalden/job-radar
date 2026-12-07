// Code node "Format digest". Mode: Run Once for All Items.
//
// Input:  the row of "Radar status" (db/queries/digest-status.sql).
// Needs:  "Digest due" (date label) and "Digest jobs" (db/queries/digest-jobs.sql;
//         "Always Output Data" on, so it may hold one empty item).
// Output: one item per Telegram message: { text }.
import { formatDigest } from '../lib/telegram.js';

export function run() {
  const { digest_date_label: dateLabel, late_since: lateSince } = $('Digest due').first().json;
  const jobs = $('Digest jobs')
    .all()
    .map((item) => item.json)
    .filter((job) => job.job_id != null);
  // digest-jobs.sql adds the number of all candidates to every row.
  const total = jobs.length > 0 ? Number(jobs[0].total_candidates) : 0;
  return formatDigest({ dateLabel, jobs, total, status: $input.first().json, lateSince }).map((text) => ({ json: { text } }));
}
