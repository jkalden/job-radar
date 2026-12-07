// Code node "Read feeds". Mode: Run Once for All Items.
//
// Input:  one item per company feed request (Personio, Greenhouse, Ashby,
//         Recruitee), in the order of "Feeds to fetch";
//         the feed text in `data`, or `error` when the request failed.
// Needs:  "Feeds to fetch" (the watchlist rows) and "Scope config".
// Output: one item per position inside the market scope, in the unified format.
import { readCompanyFeeds } from '../lib/company-feeds.js';
import { createScopeFilter } from '../lib/scope.js';

export function run() {
  const companies = $('Feeds to fetch').all().map((item) => item.json);
  const responses = $input.all().map((item) => item.json);
  const { jobs } = readCompanyFeeds(responses, companies, createScopeFilter($('Scope config').first().json.data));
  return jobs.map((job) => ({ json: job }));
}
