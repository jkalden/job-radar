// Code node "Read alert mails". Mode: Run Once for All Items.
//
// Input:  one item per mail from "Get message" (Gmail, format=full); a failed
//         fetch carries `error` and is left for the next run.
// Needs:  "Scope config".
// Output: one item per posting inside the market scope, in the unified format.
//         The last item may be { scope_rejects: [...] }: postings outside the scope, saved by store_posting.
import { alertPostings, parseAlertMail } from '../lib/alert-mails.js';
import { createScopeFilter, keepInScope, rejectsItem } from '../lib/scope.js';

export function run() {
  const inScope = createScopeFilter($('Scope config').first().json.data);
  const jobs = $input.all()
    .filter((item) => !item.json.error && item.json.id)
    .flatMap((item) => alertPostings(parseAlertMail(item.json)));
  const rejects = [];
  return [...keepInScope(jobs, inScope, rejects).map((job) => ({ json: job })), ...rejectsItem(rejects)];
}
