// Code node "Format instant". Mode: Run Once for All Items.
//
// Input:  rows of "Instant jobs" (db/queries/digest-jobs.sql with $2 = true), at least one.
// Output: one item: { text, job_ids }.
import { formatInstant } from '../lib/telegram.js';

export function run() {
  return [{ json: formatInstant({ jobs: $input.all().map((item) => item.json) }) }];
}
