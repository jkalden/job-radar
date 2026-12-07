// Code node "Career results". Mode: Run Once for All Items.
//
// Needs:  "Find job links".
// Output: one item { results, switches, positions }: results for "Save feed
//         results" and "Finish run"; switches = companies whose career page
//         points to an ATS interface, for "Switch to ATS".
import { watchlistEntry } from '../lib/watchlist.js';

export function run() {
  const pages = $('Find job links').first().json.pages;
  const results = pages.filter((p) => !p.switch_to).map(({ links, ...result }) => result);
  const switches = pages
    .filter((p) => p.switch_to)
    .map((p) => ({ company_id: p.company_id, ...watchlistEntry(p.switch_to) }))
    .filter((s) => s.ats && s.ats !== 'careers');
  return [{ json: { results, switches, positions: pages.reduce((sum, p) => sum + p.ids.length, 0) } }];
}
