// Code node "Robots check". Mode: Run Once for All Items.
//
// Input:  one robots.txt answer per link, in the order of "Links to check"
//         (a missing one arrives as a 404 error and allows everything, an unreadable one nothing).
// Needs:  "Links to check".
// Output: the links whose robots.txt allows reading the page.
import { robotsAnswerAllows } from '../lib/robots.js';

export function run() {
  const links = $('Links to check').all().map((item) => item.json);
  const out = [];
  $input.all().forEach((item, i) => {
    const link = links[i];
    if (!link) return;
    const path = link.url.replace(/^https:\/\/[^/?#]+/, '') || '/';
    if (robotsAnswerAllows(item.json, path).allowed) out.push({ json: link });
  });
  return out;
}
