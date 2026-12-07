// Code node "Check pages". Mode: Run Once for All Items.
//
// Input:  one answer per allowed candidate (career page or ATS feed), in the
//         order of "Robots check".
// Output: one item { rows } for "Save new companies": only candidates whose
//         page is a readable job list with at least one job.
import { readCareerPages } from '../lib/careers.js';
import { readCompanyFeeds } from '../lib/company-feeds.js';

export function run() {
  const rows = $('Robots check').all().map((item) => item.json);
  const ok = [];
  $input.all().forEach((item, i) => {
    const row = rows[i];
    if (!row) return;
    const company = { company_id: 0, name: row.name, ats: row.ats, slug: row.slug, feed_url: row.feed_url, initial: true };
    const [result] = row.ats === 'careers'
      ? readCareerPages([item.json], [company])
      : readCompanyFeeds([item.json], [company], () => false).results;
    if (result.ok && result.ids.length > 0) {
      const { robots_url: robotsUrl, ...rest } = row;
      ok.push(rest);
    }
  });
  return [{ json: { rows: ok } }];
}
