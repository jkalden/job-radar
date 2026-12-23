// Code node "New companies". Mode: Run Once for All Items.
//
// Input:  rows of watchlist-candidates.sql ("Always Output Data": may be one empty item).
// Output: one item per company not yet watched, { ...row, robots_url }; robots_url is missing
//         without a feed. Without a company one empty item, so the probe still runs.
import { watchlistRows } from '../lib/watchlist.js';

export function run() {
  const candidates = $input.all().map((item) => item.json).filter((row) => row.company);
  const watched = new Set(candidates[0]?.watched);
  const rows = watchlistRows(candidates, 'found').filter((row) => !watched.has(row.name_key)).map((row) => ({ ...row, robots_url: row.feed_url?.replace(/^(https:\/\/[^/]+).*$/, '$1/robots.txt') }));
  return (rows.length > 0 ? rows : [{}]).map((row) => ({ json: row }));
}
