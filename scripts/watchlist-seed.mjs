// Seeds the company watchlist from the employers of earlier relevant finds.
//
//   npm run watchlist:seed -- data/private/goldset_suchlauf1-3.json
//
// Takes the companies of all entries labelled "relevant". A Personio link in
// the entry gives the feed address directly; the others are probed by the
// next run of 08 Fetch Personio. The goldset is private, so is the list it
// produces: it lives only in the local database.
import { readFileSync } from 'node:fs';
import { personioSlugs } from '../src/lib/personio.js';
import { watchlistRows } from '../src/lib/watchlist.js';
import { radarExecute, radarQuery } from './lib/stack.mjs';

const file = process.argv[2] ?? 'data/private/goldset_suchlauf1-3.json';
const entries = JSON.parse(readFileSync(file, 'utf8')).stellen;
if (!Array.isArray(entries)) throw new Error(`${file}: expected a "stellen" list`);

const relevant = entries.filter((e) => e.label === 'relevant');
const rows = watchlistRows(relevant.map((e) => ({ company: e.firma, slug: personioSlugs(e.url)[0] ?? null })), 'seed');
const tag = '$rows$';
const payload = JSON.stringify(rows);
if (payload.includes(tag)) throw new Error('delimiter inside the data');
const sql = readFileSync('db/queries/save-watchlist-companies.sql', 'utf8').replace('$1::jsonb', `${tag}${payload}${tag}::jsonb`);
radarExecute(sql);

const summary = radarQuery("SELECT status, count(*)::integer AS n FROM companies WHERE origin = 'seed' GROUP BY status ORDER BY status");
console.log(`${relevant.length} relevant entries -> ${rows.length} companies, ${rows.filter((r) => r.slug).length} with a known Personio feed`);
console.log('watchlist (seed):', JSON.stringify(summary));
