// Code node "Robots check". Mode: Run Once for All Items.
//
// Input:  one robots.txt answer per candidate, in the order of the candidates
//         (a missing one arrives as a 404 error and allows everything, an unreadable one nothing).
// Needs:  "Read search answer".
// Output: one item per candidate whose page robots.txt allows reading.
import { robotsAnswerAllows } from '../lib/robots.js';

export function run() {
  const rows = $('Read search answer').first().json.rows;
  const out = [];
  $input.all().forEach((item, i) => {
    const row = rows[i];
    if (!row) return;
    const path = row.feed_url.replace(/^https:\/\/[^/]+/, '') || '/';
    if (robotsAnswerAllows(item.json, path).allowed) out.push({ json: row });
  });
  return out;
}
