// Adds companies to the watchlist from a script: each feed or career page is
// checked once before it is used (robots.txt allows it, the answer is a complete
// list). Used by watchlist-seed.mjs and the import of the agent search's list.
import { readFileSync } from 'node:fs';
import { canonicalUrl } from '../../src/lib/canonical-url.js';
import { readCareerPages } from '../../src/lib/careers.js';
import { readCompanyFeeds } from '../../src/lib/company-feeds.js';
import { robotsAnswerAllows } from '../../src/lib/robots.js';
import { radarExecute, radarQuery } from './stack.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request in the shape of n8n's HTTP node: { data } or { error: { message: "404 - ..." } }. */
const get = (url) => fetch(url, { signal: AbortSignal.timeout(30000) })
  .then(async (r) => (r.ok ? { data: await r.text() } : { error: { message: `${r.status} - HTTP error` } }))
  .catch((error) => ({ error: { message: error.message } }));

const samePage = (a, b) => [a, b].map((url) => canonicalUrl(url)?.replace(/\?.*$/, '').replace(/\/$/, '')).every((url, _, all) => url && url === all[0]);

/** @returns null when the row's feed can be used, else the reason */
async function problemOf(row) {
  const [, origin, path] = /^(https:\/\/[^/]+)(\/.*)?$/.exec(row.feed_url);
  const verdict = robotsAnswerAllows(await get(`${origin}/robots.txt`), path ?? '/');
  if (!verdict.allowed) return verdict.reason;
  await pause(1000);
  const response = await get(row.feed_url);
  const company = { company_id: 0, name: row.name, ats: row.ats, slug: row.slug, feed_url: row.feed_url, initial: true };
  const [result] = row.ats === 'careers' ? readCareerPages([response], [company]) : readCompanyFeeds([response], [company], () => false).results;
  if (!result.ok) return result.error;
  // A page above a posting may be a blog or a landing page: it is the job list only when it shows the posting.
  if (row.ats === 'careers' && row.postings && !result.links.some((link) => row.postings.some((url) => samePage(link, url)))) return 'the page does not list the posting';
  return null;
}

// Some companies' feed fails while the HTML job list of the same system works.
const LIST_PAGES = {
  personio: (slug) => `https://${slug}.jobs.personio.com/`,
  softgarden: (slug) => `https://${slug}.softgarden.io/de/vacancies`,
};

/** Checks the feed of every row -> [{ row, problem }]; `row` holds the list page instead where only that works. */
export function checkFeeds(rows) {
  // One company starts per second, so a host shared by several is not hit at once.
  return Promise.all(rows.map(async (row, i) => {
    await pause(i * 1000);
    const problem = await problemOf(row);
    if (!problem || !LIST_PAGES[row.ats]) return { row, problem };
    const page = { ...row, ats: 'careers', slug: null, feed_url: LIST_PAGES[row.ats](row.slug), postings: undefined };
    return (await problemOf(page)) ? { row, problem } : { row: page, problem: null };
  }));
}

/** Rows whose company or feed is not watched yet: nothing to check or save for the others. */
export function notWatched(rows) {
  const active = radarQuery("SELECT name_key, feed_url FROM companies WHERE status = 'active'");
  const known = new Set(active.flatMap((c) => [c.name_key, c.feed_url]));
  return rows.filter((row) => !known.has(row.name_key) && !known.has(row.feed_url));
}

/** Saves rows with the query of 08 and 11 -> { added, updated }. */
export function saveCompanies(rows) {
  const tag = '$rows$';
  const payload = JSON.stringify(rows);
  if (payload.includes(tag)) throw new Error('delimiter inside the data');
  const sql = readFileSync('db/queries/save-watchlist-companies.sql', 'utf8').replace('$1::jsonb', () => `${tag}${payload}${tag}::jsonb`);
  const [added, updated] = radarExecute(`\\pset format unaligned\n\\pset tuples_only on\n${sql}`).trim().split('|').map(Number);
  return { added, updated };
}
