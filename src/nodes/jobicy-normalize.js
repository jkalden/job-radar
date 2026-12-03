// Code node "Normalize Jobicy". Mode: Run Once for All Items.
//
// Input:  one item per API page, as the HTTP Request node returns them.
// Needs:  a node named "Scope config" ("Extract from File", JSON) whose first
//         item holds config/scope.json under `data`.
// Output: one item per posting inside the market scope, in the unified format.
// Fails:  when hundreds of postings arrive and not one is in scope.
import { collectJobicy } from '../lib/collect.js';

export function run() {
  const pages = $input.all().map((item) => item.json);
  const scope = $('Scope config').first().json.data;
  const jobs = collectJobicy(pages, scope);
  const fetched = pages.reduce((sum, page) => sum + page.jobs.length, 0);
  if (jobs.length === 0 && fetched >= 100) {
    throw new Error(`None of ${fetched} postings is in scope: check the API format and config/scope.json`);
  }
  return jobs.map((job) => ({ json: job }));
}
