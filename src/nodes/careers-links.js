// Code node "Find job links". Mode: Run Once for All Items.
//
// Input:  one item per career list page, in the order of "Career pages";
//         the page as text in `data`, or `error` when the request failed.
// Output: one item { pages, ids }: per company the links and the result for
//         save_feed_results; `ids` = every listed id, for "Known postings".
import { readCareerPages } from '../lib/careers.js';

export function run() {
  const companies = $('Career pages').all().map((item) => item.json);
  const pages = readCareerPages($input.all().map((item) => item.json), companies);
  return [{ json: { pages, ids: pages.flatMap((p) => p.ids) } }];
}
