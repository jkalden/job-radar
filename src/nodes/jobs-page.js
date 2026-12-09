// Code node "Build page". Mode: Run Once for All Items.
//
// Input:  the rows of "Jobs" (db/queries/jobs-page.sql; "Always Output Data"
//         on, so an empty list still gives one empty item).
// Output: one item { html } for "Respond".
import { renderJobsPage } from '../lib/jobs-page.js';

export function run() {
  const jobs = $input.all().map((item) => item.json);
  return [{ json: { html: renderJobsPage(jobs) } }];
}
