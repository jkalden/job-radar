// Code node "New companies". Mode: Run Once for All Items.
//
// Input:  rows of watchlist-candidates.sql ("Always Output Data": may be one empty item).
// Output: one item { rows } for "Save new companies", possibly empty.
import { watchlistRows } from '../lib/watchlist.js';

export function run() {
  const candidates = $input.all().map((item) => item.json).filter((row) => row.company);
  return [{ json: { rows: watchlistRows(candidates, 'found') } }];
}
