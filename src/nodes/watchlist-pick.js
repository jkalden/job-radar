// Code node "Pick feeds". Mode: Run Once for All Items.
//
// Input:  the probe answers, in the order of "Probe URLs".
// Output: one item { probes: [{ company_id, slug | null }] } for "Save probes".
import { pickFeeds } from '../lib/watchlist.js';

export function run() {
  const requests = $('Probe URLs').all().map((item) => item.json);
  return [{ json: { probes: pickFeeds(requests, $input.all().map((item) => item.json)) } }];
}
