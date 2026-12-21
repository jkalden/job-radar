// Code node "Read postings". Mode: Run Once for All Items.
//
// Input:  one item per fetched detail page, in the order of "New detail pages".
// Needs:  "New detail pages" and "Scope config".
// Output: one item per posting inside the market scope, in the unified format.
//         The last item may be { scope_rejects: [...] }: postings outside the scope and pages
//         that are no posting, saved by store_posting.
import { readDetailPages } from '../lib/careers.js';
import { createScopeFilter, keepInScope, rejectsItem } from '../lib/scope.js';

export function run() {
  const requests = $('New detail pages').all().map((item) => item.json);
  const inScope = createScopeFilter($('Scope config').first().json.data);
  const { jobs, rejects } = readDetailPages($input.all().map((item) => item.json), requests);
  return [...keepInScope(jobs, inScope, rejects).map((job) => ({ json: job })), ...rejectsItem(rejects)];
}
