// Code node "Probe URLs". Mode: Run Once for All Items.
//
// Input:  pending companies (companies-to-probe.sql).
// Output: one item per feed address to try: { company_id, slug, url }.
import { probeRequests } from '../lib/watchlist.js';

export function run() {
  return probeRequests($input.all().map((item) => item.json)).map((request) => ({ json: request }));
}
