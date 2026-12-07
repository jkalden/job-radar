// Code node "Read postings". Mode: Run Once for All Items.
//
// Input:  one item per fetched detail page, in the order of "New detail pages".
// Needs:  "New detail pages" and "Scope config".
// Output: one item per posting inside the market scope, in the unified format.
import { jobFromDetail } from '../lib/careers.js';
import { createScopeFilter } from '../lib/scope.js';

export function run() {
  const requests = $('New detail pages').all().map((item) => item.json);
  const inScope = createScopeFilter($('Scope config').first().json.data);
  const out = [];
  $input.all().forEach((item, i) => {
    const request = requests[i];
    if (!request || item.json.error || typeof item.json.data !== 'string') return;
    const job = jobFromDetail(item.json.data, request.url, request);
    if (!job) return;
    const { in_scope: isInScope, matched } = inScope(job);
    if (isInScope) out.push({ json: { ...job, scope_keywords: matched } });
  });
  return out;
}
