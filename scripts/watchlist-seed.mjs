// Seeds the company watchlist from the employers of earlier finds.
//
//   npm run watchlist:seed -- data/private/goldset_v2.json
//
// Takes the companies of all entries labelled "relevant" or "grenzfall". The
// entry's link says where the company's own job list is: a Personio,
// Greenhouse, Ashby or Recruitee feed, or a career page (join.com, Breezy,
// own website). Every feed is checked once before it is used: robots.txt must
// allow it and the answer must be a complete list. Companies without a usable
// feed stay "pending" for the Personio probe and the weekly employer search.
// The goldset is private, so is this list: it lives only in the local database.
import { readFileSync } from 'node:fs';
import { readCareerPages } from '../src/lib/careers.js';
import { readCompanyFeeds } from '../src/lib/company-feeds.js';
import { robotsAllows } from '../src/lib/robots.js';
import { watchlistRows } from '../src/lib/watchlist.js';
import { radarExecute, radarQuery } from './lib/stack.mjs';

const file = process.argv[2] ?? 'data/private/goldset_v2.json';
const entries = JSON.parse(readFileSync(file, 'utf8')).stellen;
if (!Array.isArray(entries)) throw new Error(`${file}: expected a "stellen" list`);

const wanted = entries.filter((e) => e.label === 'relevant' || e.label === 'grenzfall');
const rows = watchlistRows(wanted.map((e) => ({ company: e.firma, url: e.url })), 'seed');
const pause = () => new Promise((resolve) => setTimeout(resolve, 1000));
const everyone = () => true;

async function check(row) {
  const parts = /^https?:\/\/([^/]+)(\/[^?#]*)?/.exec(row.feed_url);
  const robots = await fetch(`https://${parts[1]}/robots.txt`).then((r) => (r.ok ? r.text() : '')).catch(() => '');
  const verdict = robotsAllows(robots, parts[2] ?? '/');
  if (!verdict.allowed) return verdict.reason;
  await pause();
  const response = await fetch(row.feed_url).then(async (r) => (r.ok ? { data: await r.text() } : { error: { message: `HTTP ${r.status}` } })).catch((error) => ({ error }));
  const company = { company_id: 0, name: row.name, ats: row.ats, slug: row.slug, feed_url: row.feed_url, initial: true };
  const [result] = row.ats === 'careers' ? readCareerPages([response], [company]) : readCompanyFeeds([response], [company], everyone).results;
  return result.ok ? null : result.error;
}

const report = [];
for (const row of rows) {
  if (!row.feed_url) continue;
  let problem = await check(row);
  if (problem && row.ats === 'personio') {
    // Personio's XML feed fails for some companies while their HTML job page works (seen with Firma).
    const page = { ...row, ats: 'careers', slug: null, feed_url: `https://${row.slug}.jobs.personio.com/` };
    if (!(await check(page))) {
      Object.assign(row, page);
      problem = null;
    }
  }
  report.push(`${problem ? 'no feed ' : 'feed ok '} ${row.ats.padEnd(10)} ${row.feed_url.replace(/^https:\/\//, '').slice(0, 50).padEnd(50)} ${problem ? `(${problem})` : ''}`);
  if (problem) Object.assign(row, { ats: null, slug: null, feed_url: null });
  await pause();
}

const tag = '$rows$';
const payload = JSON.stringify(rows);
if (payload.includes(tag)) throw new Error('delimiter inside the data');
const sql = readFileSync('db/queries/save-watchlist-companies.sql', 'utf8').replace('$1::jsonb', `${tag}${payload}${tag}::jsonb`);
process.stdout.write(radarExecute(sql));
console.log(report.join('\n'));
console.log(`${wanted.length} entries -> ${rows.length} companies, ${rows.filter((r) => r.feed_url).length} with a checked feed`);
console.log('watchlist:', JSON.stringify(radarQuery('SELECT status, ats, count(*)::integer AS n FROM companies GROUP BY status, ats ORDER BY status, ats')));
