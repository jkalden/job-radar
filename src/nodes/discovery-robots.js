// Code node "Robots check". Mode: Run Once for All Items.
//
// Input:  one robots.txt answer per candidate, in the order of the candidates
//         (a missing robots.txt arrives as an error and allows everything).
// Needs:  "Read search answer".
// Output: one item per candidate whose page robots.txt allows reading.
import { robotsAllows } from '../lib/robots.js';

export function run() {
  const rows = $('Read search answer').first().json.rows;
  const out = [];
  $input.all().forEach((item, i) => {
    const row = rows[i];
    if (!row) return;
    const text = typeof item.json.data === 'string' && !item.json.error ? item.json.data : '';
    const path = row.feed_url.replace(/^https:\/\/[^/]+/, '') || '/';
    if (robotsAllows(text, path).allowed) out.push({ json: row });
  });
  return out;
}
