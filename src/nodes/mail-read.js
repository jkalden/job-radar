// Code node "Read alert mails". Mode: Run Once for All Items.
//
// Input:  one item per mail from "Get message" (Gmail, format=full); a failed
//         fetch carries `error` and is left for the next run.
// Needs:  "Scope config".
// Output: one item per posting inside the market scope, in the unified format.
import { alertPostings, parseAlertMail } from '../lib/alert-mails.js';
import { createScopeFilter } from '../lib/scope.js';

export function run() {
  const inScope = createScopeFilter($('Scope config').first().json.data);
  const out = [];
  for (const item of $input.all()) {
    if (item.json.error || !item.json.id) continue;
    for (const job of alertPostings(parseAlertMail(item.json))) {
      const { in_scope: isInScope, matched } = inScope(job);
      if (isInScope) out.push({ json: { ...job, scope_keywords: matched } });
    }
  }
  return out;
}
