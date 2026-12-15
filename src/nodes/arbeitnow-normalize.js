// Code node "Normalize Arbeitnow". Mode: Run Once for All Items.
//
// Input:  one item per API page, as the HTTP Request node returns them.
// Needs:  a node named "Scope config" ("Extract from File", JSON) whose first
//         item holds config/scope.json under `data`.
// Output: one item per posting inside the market scope, in the unified format.
//         The last item may be { scope_rejects: [...] }: postings outside the scope, saved by store_posting.
// Fails:  when hundreds of postings arrive and not one is in scope. That points
//         to a changed API format or a broken scope file, and failing sends it
//         to the error workflow instead of ending the run silently.
//
// This file is the only place that touches n8n's globals ($input, $). They
// are used directly, with the node name as a plain string: n8n reads the code
// before running it to decide which nodes' data the Code node needs.
// The logic lives in src/lib and is tested there.
import { collectArbeitnow } from '../lib/collect.js';
import { rejectsItem } from '../lib/scope.js';

export function run() {
  const pages = $input.all().map((item) => item.json);
  const scope = $('Scope config').first().json.data;
  const rejects = [];
  const jobs = collectArbeitnow(pages, scope, rejects);
  const fetched = pages.reduce((sum, page) => sum + page.data.length, 0);
  if (jobs.length === 0 && fetched > 0) {
    throw new Error(`None of ${fetched} postings is in scope: check the API format and config/scope.json`);
  }
  return [...jobs.map((job) => ({ json: job })), ...rejectsItem(rejects)];
}
