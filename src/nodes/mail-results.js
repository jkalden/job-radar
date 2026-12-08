// Code node "Mail results". Mode: Run Once for All Items.
//
// Needs:  "Get message" (when there were new mails), "Scope config", "Start run".
// Output: one item { mails, read, in_scope } for "Save mails" and "Finish run".
//         A mail whose fetch failed is not listed, so the next run reads it again.
import { alertPostings, parseAlertMail } from '../lib/alert-mails.js';
import { createScopeFilter } from '../lib/scope.js';

export function run() {
  const fetched = $('Get message').isExecuted ? $('Get message').all().map((item) => item.json) : [];
  const inScope = createScopeFilter($('Scope config').first().json.data);
  const runId = $('Start run').first().json.run_id;
  const mails = fetched
    .filter((message) => !message.error && message.id)
    .map((message) => {
      const parsed = parseAlertMail(message);
      const postings = alertPostings(parsed);
      return {
        message_id: parsed.message_id,
        provider: parsed.provider,
        kind: parsed.kind,
        received_at: parsed.received_at,
        postings: postings.length,
        postings_in_scope: postings.filter((job) => inScope(job).in_scope).length,
        problems: parsed.problems,
        run_id: runId,
      };
    });
  return [{ json: { mails, read: mails.length, in_scope: mails.reduce((sum, m) => sum + m.postings_in_scope, 0) } }];
}
