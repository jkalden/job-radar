// Code node "Read search answer". Mode: Run Once for All Items.
//
// Input:  the answer of "Search with Claude" (On Error: Continue).
// Needs:  "Build search request" and "Models config".
// Output: one item { record, rows }: `record` for "Save search cost", `rows`
//         = candidate company feeds (each with a robots_url) still to be checked.
import { readDiscoveryAnswer } from '../lib/discovery.js';
import { watchlistRows } from '../lib/watchlist.js';

export function run() {
  const request = $('Build search request').first().json;
  const models = $('Models config').first().json.data;
  const answer = readDiscoveryAnswer($input.first().json, { model: request.request_body.model, prices: models.prices_usd_per_mtok });
  const rows = watchlistRows(answer.candidates, 'found')
    .filter((row) => row.feed_url)
    .map((row) => ({ ...row, robots_url: row.feed_url.replace(/^(https:\/\/[^/]+).*$/, '$1/robots.txt') }));
  const record = { model: request.request_body.model, searches: answer.searches, cost_usd: answer.cost_usd, problems: answer.problems, found: rows.length, company_ids: request.company_ids };
  return [{ json: { record, rows } }];
}
