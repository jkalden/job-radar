// Code node "Robots check". Mode: Run Once for All Items.
//
// Input:  one robots.txt answer per link, in the order of "Links to check"
//         (a missing robots.txt arrives as an error and allows everything).
// Needs:  "Links to check".
// Output: the links whose robots.txt allows reading the page.
import { robotsAllows } from '../lib/robots.js';

export function run() {
  const links = $('Links to check').all().map((item) => item.json);
  const out = [];
  $input.all().forEach((item, i) => {
    const link = links[i];
    if (!link) return;
    const text = typeof item.json.data === 'string' && !item.json.error ? item.json.data : '';
    const path = link.url.replace(/^https:\/\/[^/?#]+/, '') || '/';
    if (robotsAllows(text, path).allowed) out.push({ json: link });
  });
  return out;
}
