// Code node "Read postings". Mode: Run Once for All Items.
//
// Input:  one item per fetched detail page, in the order of "New detail pages".
// Needs:  "New detail pages" and "Scope config".
// Output: one item per posting inside the market scope, in the unified format.
//         The last item may be { scope_rejects: [...] }: postings outside the scope, saved by store_posting.
import { jobFromDetail } from '../lib/careers.js';
import { createScopeFilter, keepInScope, rejectsItem } from '../lib/scope.js';

export function run() {
  const requests = $('New detail pages').all().map((item) => item.json);
  const inScope = createScopeFilter($('Scope config').first().json.data);
  const jobs = $input.all().map((item, i) => {
    const request = requests[i];
    if (!request || item.json.error || typeof item.json.data !== 'string') return null;
    return jobFromDetail(item.json.data, request.url, request);
  });
  const rejects = [];
  return [...keepInScope(jobs.filter(Boolean), inScope, rejects).map((job) => ({ json: job })), ...rejectsItem(rejects)];
}
