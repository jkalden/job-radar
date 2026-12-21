// Code node "New detail pages". Mode: Run Once for All Items.
//
// Input:  rows of known-postings.sql (may be one empty item).
// Needs:  "Find job links" and "Career pages".
// Output: one item per job link the radar does not have yet, at most MAX_NEW_DETAIL_PAGES
//         per run, spread over the companies: { company_id, name, initial, url }.
import { newDetailPages } from '../lib/careers.js';

export function run() {
  const known = new Set($input.all().map((item) => item.json.source_job_id).filter(Boolean));
  const companies = new Map($('Career pages').all().map((item) => [item.json.company_id, item.json]));
  return newDetailPages($('Find job links').first().json.pages, known, companies).map((json) => ({ json }));
}
