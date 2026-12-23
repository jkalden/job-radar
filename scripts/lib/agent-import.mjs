// Takes the agent search's list over into the radar (plan addendum 8, package
// E): which entries are new, which page may be read for their text, and the SQL
// that stores them. Pure functions, the network comes in as `fetchPage`;
// scripts/agent-import.mjs does the I/O.
//
// The list is untrusted text. Only a link to the employer's own site or a known
// applicant tracking system is ever requested, over https, where robots.txt
// allows it, once per posting. Anything else, known job board or not, stays
// title-only, like a posting from an alert mail.
import { canonicalUrl, hostOf } from '../../src/lib/canonical-url.js';
import { dedupeKey, normalizeCompany } from '../../src/lib/dedupe-key.js';
import { unifiedJob } from '../../src/lib/normalize.js';
import { postingKey } from '../../src/lib/posting-key.js';
import { lookupPosting, sameTitle } from '../../src/lib/posting-lookup.js';
import { closedVerdict } from '../../src/lib/posting-recheck.js';
import { robotsAllows } from '../../src/lib/robots.js';
import { isJobBoard, watchlistEntry, watchlistRows } from '../../src/lib/watchlist.js';
import { createRefMatcher } from './relevance.mjs';

const ATS = /\.(jobs\.personio\.(de|com)|greenhouse\.io|ashbyhq\.com|recruitee\.com|breezy\.hr|zohorecruit\.(com|eu)|lever\.co|softgarden\.io|teamtailor\.com|smartrecruiters\.com|myworkday(site|jobs)\.com)$|^(join|apply\.workable)\.com$/;
// A domain that sounds like a job board counts as the employer's only when it is exactly the company's name.
const BOARD_LIKE = /job|stelle|karriere|career|arbeit|recruit|talent/;

/**
 * The link as it may be requested, or null: https, no job board, and either a
 * known ATS or a domain that carries the company's name. An allow list on
 * purpose: a job board nobody has heard of fails it.
 */
export function employerPage(url, company) {
  let parsed;
  try {
    parsed = new URL(String(url ?? '').trim());
  } catch {
    return null;
  }
  // No user name in the link: "https://employer.example@board.example/" must not pass as either.
  if (parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password || isJobBoard(parsed.href)) return null;
  parsed.hash = '';
  if (ATS.test(parsed.hostname)) return parsed.href;
  const domain = (parsed.hostname.split('.').at(-2) ?? '').replace(/-/g, '');
  const words = normalizeCompany(company).split(' ');
  const named = domain !== '' && (domain === words.join('') || (words[0].length >= 3 && domain.includes(words[0]) && !BOARD_LIKE.test(domain)));
  return named ? parsed.href : null;
}

// JOIN's terms forbid access by an automated system, SmartRecruiters' API keeps all bots out (both read 2026-12-23).
const NOT_WATCHED = /(^|\.)(join|smartrecruiters)\.com$/;

/**
 * The list's employers whose own job list the radar can read, as rows for the
 * watchlist: the link points to a system with a feed, or to the employer's own
 * site (employerPage). Never a job board. `postings`: the list's links of that
 * employer; its own page counts only when it lists one of them (checkFeeds).
 */
export function employersToWatch(entries) {
  const candidates = entries.flatMap(({ company, url }) => {
    const feed = watchlistEntry(url);
    if (!feed || NOT_WATCHED.test(hostOf(url))) return [];
    return feed.ats !== 'careers' || employerPage(url, company) ? [{ company, url }] : [];
  });
  return watchlistRows(candidates, 'agent').map((row) => ({ ...row, postings: candidates.filter((c) => watchlistEntry(c.url).feed_url === row.feed_url).map((c) => c.url) }));
}

/** The agent's rating as a number from 0 to 10, or null. */
export function agentFit(text) {
  const fit = Number.parseFloat(String(text ?? '').replace(',', '.'));
  return fit >= 0 && fit <= 10 ? fit : null;
}

/**
 * "2026-12-19" or "19.12.2026" -> "2026-12-19"; null for anything else and for
 * a day after today. Today is the local day: the radar's PC runs in its time zone.
 */
export function publishedDay(text, now = new Date()) {
  const value = String(text ?? '').trim();
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  const iso = german ? `${german[3]}-${german[2].padStart(2, '0')}-${german[1].padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0];
  const date = new Date(`${iso}T00:00:00Z`);
  // The round trip rejects days like 31.02.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  return iso > now.toLocaleDateString('sv-SE') ? null : iso;
}

/** Finds the radar's job for an entry: same key, same posting number or title at the company, or same link and title. */
function createKnownJobs(jobs) {
  const byKey = new Map(jobs.map((job) => [job.dedupe_key, job]));
  const byUrl = new Map(jobs.flatMap((job) => job.urls.map((url) => [canonicalUrl(url), job])));
  const byRef = createRefMatcher(jobs.flatMap((job) => job.urls.map((url) => ({ firma: job.company, titel: job.title, url, job }))));
  return ({ company, title, url, key }) => {
    const sameLink = byUrl.get(url);
    // A link alone is not enough: some entries link to a list page that holds several jobs.
    return byKey.get(key) ?? byRef({ company, title, urls: [url] })?.ref.job
      ?? (sameLink && (sameTitle(title, sameLink.title) || sameTitle(sameLink.title, title)) ? sameLink : null);
  };
}

/**
 * What to do with each entry of the list.
 * @param entries parseAgentList
 * @param jobs    [{ job_id, title, company, dedupe_key, urls, has_text, closed, agent_ids }]
 * @returns [{ action, entry, company, url, key, source_job_id, fit, known, page }]
 *   action: 'store'       new to the import; `page` is the link to read for text, or null
 *           'again'       imported before: only the rating is refreshed, nothing is requested
 *           'closed'      the radar knows the posting as closed
 *           'duplicate'   a second entry for the same posting in this list
 *           'incomplete'  no title, company or link
 */
export function planImport(entries, jobs) {
  const find = createKnownJobs(jobs);
  const imported = new Map(jobs.flatMap((job) => (job.agent_ids ?? []).map((id) => [id, job])));
  const seen = new Set();
  const rows = entries.map((entry) => {
    const company = String(entry.company ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    return { entry, company, url: canonicalUrl(entry.url), key: dedupeKey(company, entry.title), fit: agentFit(entry.fit), page: employerPage(entry.url, company) };
  });
  // Of two entries for one posting, the one with the employer's link counts.
  return rows.sort((a, b) => Boolean(b.page) - Boolean(a.page)).map((row) => {
    if (!row.key || !row.url) return { ...row, action: 'incomplete' };
    const id = `agent:${row.key}`;
    if (seen.has(id)) return { ...row, action: 'duplicate' };
    seen.add(id);
    if (imported.has(id)) return { ...row, action: 'again', source_job_id: id, known: imported.get(id) };
    const known = find({ company: row.company, title: row.entry.title, url: row.url, key: row.key });
    if (known?.closed) return { ...row, action: 'closed', known };
    return { ...row, action: 'store', source_job_id: id, known, page: known?.has_text ? null : row.page };
  });
}

const MAX_REDIRECTS = 5;

/**
 * Reads a posting's page on the employer's site once. Every redirect is checked
 * like the first link, so a page that forwards to a job board is never followed.
 * @param fetchPage fetch, or a stand-in in tests
 * @returns { html, url } or { problem, closed }
 */
export async function readEmployerPage(link, company, fetchPage, robotsByHost = new Map()) {
  const request = async (start, allowed) => {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      url = employerPage(url, company);
      if (!url) return { problem: 'left_employer' };
      const refused = await allowed(url);
      if (refused) return { problem: refused };
      let response;
      try {
        response = await fetchPage(url, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
        const target = response.status >= 300 && response.status < 400 && response.headers.get('location');
        if (!target) return { status: response.status, body: await response.text(), url };
        url = new URL(target, url).href;
      } catch {
        return { problem: 'no_answer' };
      }
    }
    return { problem: 'too_many_redirects' };
  };
  const robots = async (url) => {
    const { origin, pathname, search } = new URL(url);
    if (!robotsByHost.has(origin)) robotsByHost.set(origin, await request(`${origin}/robots.txt`, () => null));
    const answer = robotsByHost.get(origin);
    // A missing robots.txt allows everything; one that cannot be read right now allows nothing.
    if (answer.problem || answer.status >= 500) return 'robots_unreadable';
    return robotsAllows(answer.status < 300 ? answer.body : '', pathname + search).allowed ? null : 'robots';
  };

  const page = await request(link, robots);
  if (page.problem) return page;
  const verdict = closedVerdict({ url: page.url }, page);
  if (verdict.closed) return { problem: `closed: ${verdict.reason}`, closed: true };
  return page.status < 300 ? { html: page.body, url: page.url } : { problem: `http_${page.status}` };
}

/**
 * One planned entry (and its page, when one was read) -> a row for importSql:
 * { posting, posting_key, source_job_id, agent_fit, published_on, page }, or
 * { job_id, source_job_id, agent_fit, published_on } for 'again'.
 */
export function importRow(row, page = null, now = new Date()) {
  const { entry, company, known } = row;
  const day = publishedDay(entry.published, now);
  const mark = { source_job_id: row.source_job_id, agent_fit: row.fit, published_on: day };
  if (row.action === 'again') return { job_id: known.job_id, ...mark };
  const read = page?.html
    ? lookupPosting(page.html, page.url, { job_id: 0, title: entry.title, company, dedupe_key: null })
    : { problem: page?.problem };
  // The earlier of the employer's date and the list's day (local midnight); a date in the future counts only alone.
  const dates = [read.job?.posted_at, day && new Date(`${day}T00:00`).toISOString()].filter((d) => d && Date.parse(d) <= now);
  const posted = dates.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? read.job?.posted_at ?? null;
  const posting = unifiedJob({
    ...(read.job ?? { title: entry.title, description: '', tags: [], remote_model: 'unknown', employment_type: 'unknown' }),
    company,
    location: read.job?.location || entry.location || null,
    url: row.url,
    posted_at: posted,
    source: 'agent',
    source_job_id: row.source_job_id,
  });
  // Known under another wording: the posting lands on that job instead of becoming a second one.
  // Never the key of the page's own title: it could belong to a closed job and reopen it.
  posting.dedupe_key = known?.dedupe_key ?? row.key;
  return {
    posting,
    posting_key: postingKey(company, posting.title),
    ...mark,
    ...(page && { page: { found: read.job ? 1 : 0, problems: read.problem ? [read.problem] : [], closed: page.closed === true } }),
  };
}

/**
 * The whole import as one psql script that prints { new, known }, in one
 * transaction. `end` is ROLLBACK for a rehearsal.
 */
export function importSql(rows, end = 'COMMIT') {
  const payload = JSON.stringify(rows);
  if (payload.includes('$rows$')) throw new Error('delimiter inside the data');
  return `
\\pset format unaligned
\\pset tuples_only on
BEGIN;
SELECT json_build_object('new', count(*) FILTER (WHERE s.is_new), 'known', count(*) FILTER (WHERE NOT s.is_new))
FROM jsonb_array_elements($rows$${payload}$rows$::jsonb) AS r
CROSS JOIN LATERAL import_agent_posting(r) AS s;
${end};
`;
}
