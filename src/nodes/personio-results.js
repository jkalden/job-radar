// Code node "Feed results". Mode: Run Once for All Items.
//
// Input:  the same feed answers as "Read feeds".
// Output: one item { results, positions } for "Save feed results" and "Finish run":
//         per company ok/error and the ids its complete feed listed.
import { readPersonioFeeds } from '../lib/personio.js';
import { createScopeFilter } from '../lib/scope.js';

export function run() {
  const companies = $('Feeds to fetch').all().map((item) => item.json);
  const responses = $input.all().map((item) => item.json);
  const { results } = readPersonioFeeds(responses, companies, createScopeFilter($('Scope config').first().json.data));
  const positions = results.reduce((sum, r) => sum + r.ids.length, 0);
  return [{ json: { results, positions } }];
}
