// Seeds the company watchlist from the employers of earlier finds.
//
//   npm run watchlist:seed -- data/private/goldset_v2.json
//
// Takes the companies of all entries labelled "relevant" or "grenzfall". The
// entry's link says where the company's own job list is: the feed of an
// applicant tracking system, or a career page (join.com, Breezy, own website).
// Every feed is checked once before it is used: robots.txt must allow it and
// the answer must be a complete list. Companies without a usable feed stay "pending" for the Personio probe and the weekly employer search.
// The goldset is private, so is this list: it lives only in the local database.
import { readFileSync } from 'node:fs';
import { watchlistRows } from '../src/lib/watchlist.js';
import { radarQuery } from './lib/stack.mjs';
import { checkFeeds, saveCompanies } from './lib/watchlist.mjs';

const file = process.argv[2] ?? 'data/private/goldset_v2.json';
const entries = JSON.parse(readFileSync(file, 'utf8')).stellen;
if (!Array.isArray(entries)) throw new Error(`${file}: expected a "stellen" list`);

const wanted = entries.filter((e) => e.label === 'relevant' || e.label === 'grenzfall');
const rows = watchlistRows(wanted.map((e) => ({ company: e.firma, url: e.url })), 'seed');
const checked = await checkFeeds(rows.filter((row) => row.feed_url));
const report = checked.map(({ row, problem }) => `${problem ? 'no feed ' : 'feed ok '} ${row.ats.padEnd(10)} ${row.feed_url.replace(/^https:\/\//, '').slice(0, 50).padEnd(50)} ${problem ? `(${problem})` : ''}`);
const usable = checked.map(({ row, problem }) => (problem ? { ...row, ats: null, slug: null, feed_url: null } : row));
const saved = saveCompanies([...usable, ...rows.filter((row) => !row.feed_url)]);

console.log(report.join('\n'));
console.log(`${wanted.length} entries -> ${rows.length} companies, ${usable.filter((r) => r.feed_url).length} with a checked feed, ${saved.added} added, ${saved.updated} updated`);
console.log('watchlist:', JSON.stringify(radarQuery('SELECT status, ats, count(*)::integer AS n FROM companies GROUP BY status, ats ORDER BY status, ats')));
