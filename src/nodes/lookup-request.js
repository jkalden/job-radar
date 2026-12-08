// Code node "Build lookup requests". Mode: Run Once for All Items.
//
// Input:  alert jobs without text (jobs-to-look-up.sql).
// Needs:  "Models config" (config/models.json).
// Output: one item { job_id, request_body } per job, for "Search with Claude".
import { buildLookupRequest } from '../lib/posting-lookup.js';

export function run() {
  const settings = $('Models config').first().json.data.posting_lookup;
  return $input.all().map((item) => ({ json: { job_id: item.json.job_id, request_body: buildLookupRequest(item.json, settings) } }));
}
