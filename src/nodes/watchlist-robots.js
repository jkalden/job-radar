// Code node "Robots check". Mode: Run Once for All Items.
//
// Input:  one robots.txt answer per item of "New companies", in their order
//         (without a robots_url the request fails, that item needs no check).
// Needs:  "New companies".
// Output: one item { rows } for "Save new companies", possibly empty. A company
//         whose feed or page robots.txt does not allow is saved without it.
import { robotsAnswerAllows } from '../lib/robots.js';

export function run() {
  const answers = $input.all().map((item) => item.json);
  const rows = $('New companies').all().map((item) => item.json).flatMap(({ robots_url: robotsUrl, ...row }, i) => {
    if (!row.name) return [];
    const path = (row.feed_url ?? '').replace(/^https:\/\/[^/]+/, '') || '/';
    return !robotsUrl || robotsAnswerAllows(answers[i], path).allowed ? [row] : [{ ...row, ats: null, slug: null, feed_url: null }];
  });
  return [{ json: { rows } }];
}
