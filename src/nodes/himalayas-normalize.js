// Code node "Normalize Himalayas". Mode: Run Once for All Items.
//
// Input:  one item per search page, as the HTTP Request node returns them.
// Needs:  a node named "Scope config" (config/scope.json under `data`).
// Output: one item per job inside the market scope, each job once.
// Fails:  when many jobs arrive and not one is in scope (changed API format
//         or broken scope file).
import { collectHimalayas } from '../lib/collect.js';

export function run() {
  const pages = $input.all().map((item) => item.json);
  const jobs = collectHimalayas(pages, $('Scope config').first().json.data);
  const fetched = pages.reduce((sum, page) => sum + page.jobs.length, 0);
  if (jobs.length === 0 && fetched >= 50) {
    throw new Error(`None of ${fetched} postings is in scope: check the API format and config/scope.json`);
  }
  return jobs.map((job) => ({ json: job }));
}
