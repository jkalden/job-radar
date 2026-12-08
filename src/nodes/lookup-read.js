// Code node "Read lookup answers". Mode: Run Once for All Items.
//
// Input:  one answer of "Search with Claude" per request (On Error: Continue),
//         in the order of "Build lookup requests".
// Needs:  "Build lookup requests" and "Models config".
// Output: one item { record } per job for "Save lookup cost".
import { readLookupAnswer } from '../lib/posting-lookup.js';

export function run() {
  const requests = $('Build lookup requests').all().map((item) => item.json);
  const prices = $('Models config').first().json.data.prices_usd_per_mtok;
  return $input.all().map((item, i) => {
    const request = requests[i];
    const answer = readLookupAnswer(item.json, { model: request.request_body.model, prices });
    return {
      json: {
        record: {
          job_id: request.job_id, model: request.request_body.model, searches: answer.searches, cost_usd: answer.cost_usd,
          problems: answer.problems, found: answer.url ? 1 : 0, url: answer.url,
        },
      },
    };
  });
}
