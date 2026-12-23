// Watchlist bookkeeping: which company feed a link points to, rows for
// save-watchlist-companies.sql, and the Personio probe for companies without a
// known feed. Pure functions, no n8n globals.
import { hostOf } from './canonical-url.js';
import { FEED_URLS, readCompanyFeeds } from './company-feeds.js';
import { normalizeCompany } from './dedupe-key.js';
import { personioCandidates } from './personio.js';

// Job boards and portals: a link there says nothing about the employer's own page.
// Mailboxes neither: StepStone alert postings link to their alert mail (2026-12-15).
// jobs.lever.co is no board, but its robots.txt keeps AI crawlers out: its pages are only
// linked, never fetched; Lever is read through its API (user's decision, 2026-12-23).
export const BOARDS = /(^|\.)(mail\.google\.com|accounts\.google\.com|outlook\.(live|office)\.com|linkedin\.com|stepstone\.[a-z]+|indeed\.[a-z.]+|xing\.com|arbeitsagentur\.de|arbeitnow\.com|jobicy\.com|himalayas\.app|jobexport\.de|administrator\.de|remotely\.de|zuhausejobs\.com|remoterocketship\.com|jobgether\.com|instaffo\.com|glassdoor\.[a-z.]+|kununu\.com|myworkdaysite\.com|myworkdayjobs\.com|getro\.com|jobware\.de|monster\.[a-z.]+|workeer\.de|hays\.[a-z.]+|dailyremote\.com|wearedevelopers\.com|efinancialcareers\.[a-z.]+|startupjobs\.htgf\.de|careers\.redpoint\.com|jobs\.workable\.com|heyjobs\.co|jobs(\.eu)?\.lever\.co)$/i;
// The same boards in words, for prompts that tell a model where not to link.
export const BOARD_NAMES = 'linkedin.com, stepstone.de, indeed.com, xing.com, arbeitsagentur.de, glassdoor, kununu, jobware, monster';
const URL_PARTS = /^https?:\/\/([^/?#]+)([^?#]*)/i;

/** Workday detail pages are readable (only its lists are not), so they count as the employer's own. */
export function isJobBoard(url) {
  const host = hostOf(url);
  return !host || (BOARDS.test(host) && !/(^|\.)myworkday(site|jobs)\.com$/.test(host));
}

/**
 * The company feed a job link belongs to:
 *   { ats, slug, feed_url } for a system with a feed (FEED_URLS),
 *   { ats: 'careers', slug: null, feed_url } for a career list page
 *   (join.com, Breezy, Zoho, own website: the page one level above the job),
 *   null for job boards, Workday (no readable list) and anything unreadable.
 */
export function watchlistEntry(url) {
  const parts = URL_PARTS.exec(String(url ?? '').trim());
  if (!parts) return null;
  const host = parts[1].toLowerCase();
  const path = parts[2];
  const segments = path.split('/').filter(Boolean);
  const feed = (ats, slug) => ({ ats, slug, feed_url: FEED_URLS[ats](slug) });
  let m;
  if ((m = /^([a-z0-9-]+)\.jobs\.personio\.(?:de|com)$/.exec(host))) return feed('personio', m[1]);
  if (/^(job-boards(\.eu)?|boards)\.greenhouse\.io$/.test(host) && segments[0]) return feed('greenhouse', segments[0]);
  if (host === 'jobs.ashbyhq.com' && segments[0]) return feed('ashby', segments[0]);
  if ((m = /^([a-z0-9-]+)\.recruitee\.com$/.exec(host))) return feed('recruitee', m[1]);
  if ((m = /^([a-z0-9-]+)\.(?:career\.softgarden\.de|softgarden\.io)$/.exec(host))) return feed('softgarden', m[1]);
  // "acme.teamtailor.com" or with a region, "acme.na.teamtailor.com"; "app" is Teamtailor's own login, linked from every career site.
  if (host === 'app.teamtailor.com') return null;
  if ((m = /^(?!www\.)([a-z0-9-]+(?:\.[a-z]{2})?)\.teamtailor\.com$/.exec(host))) return feed('teamtailor', m[1]);
  // d.vinci uses more than one domain, so the whole host is the slug.
  if (/^(?!www\.)[a-z0-9-]+\.dvinci(-hr\.com|\.de)$/.test(host)) return feed('dvinci', host);
  // Workable's short links ("/j/<code>") do not name the company.
  if (host === 'apply.workable.com') return segments[0] && !['j', 'api'].includes(segments[0]) ? feed('workable', segments[0]) : null;
  // Jobgether is a job board that posts through Lever (over 3,000 jobs, 40 MB per answer).
  if ((m = /^jobs(\.eu)?\.lever\.co$/.exec(host)) && segments[0] && segments[0] !== 'jobgether') return feed('lever', `${m[1] ? 'eu/' : ''}${segments[0]}`);
  if (BOARDS.test(host)) return null;
  if (host === 'join.com' && segments[0] === 'companies' && segments[1]) return { ats: 'careers', slug: null, feed_url: `https://join.com/companies/${segments[1]}` };
  if (/\.breezy\.hr$/.test(host)) return { ats: 'careers', slug: null, feed_url: `https://${host}/` };
  if (/\.zohorecruit\.(com|eu)$/.test(host)) return { ats: 'careers', slug: null, feed_url: `https://${host}/jobs/Careers` };
  if (segments.length === 0) return null;
  return { ats: 'careers', slug: null, feed_url: `https://${host}/${segments.slice(0, -1).map((s) => `${s}/`).join('')}` };
}

/**
 * Candidates ({ company, url?, slug? }) -> rows for save-watchlist-companies.sql,
 * one per company key; a known feed wins over none. `slug` is a Personio slug
 * found in a posting's text.
 */
export function watchlistRows(candidates, origin) {
  const rows = new Map();
  for (const { company, url, slug } of candidates) {
    const name = String(company ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    const nameKey = normalizeCompany(name);
    // A postcode and place is no company: a parser slipped (2026-12-15).
    if (!nameKey || /^\d{5}\s/.test(name)) continue;
    const entry = watchlistEntry(url) ?? (slug ? { ats: 'personio', slug, feed_url: FEED_URLS.personio(slug) } : null);
    const known = rows.get(nameKey);
    if (!known || (!known.feed_url && entry)) {
      rows.set(nameKey, { name, name_key: nameKey, ats: entry?.ats ?? null, slug: entry?.slug ?? null, feed_url: entry?.feed_url ?? null, origin });
    }
  }
  return [...rows.values()];
}

const PROBE_ORDER = ['ashby', 'greenhouse', 'recruitee', 'personio'];

/**
 * Companies without an interface feed -> one probe request per candidate
 * address: the company's whole name as Personio, Greenhouse, Ashby and
 * Recruitee board name. Never a single short word ("dpt" could be anyone).
 */
export function probeRequests(companies) {
  return companies.flatMap((c) => {
    const words = normalizeCompany(c.name).split(' ').filter(Boolean);
    if (words.length === 0) return [];
    const slugs = words.length === 1 && words[0].length < 5 ? [] : [...new Set([words.join('-'), words.join('')])];
    const requests = [];
    for (const ats of PROBE_ORDER) {
      const candidates = ats === 'personio' ? personioCandidates(c.name).map((p) => p.slug) : slugs;
      for (const slug of candidates) requests.push({ company_id: c.company_id, ats, slug, url: FEED_URLS[ats](slug) });
    }
    return requests;
  });
}

/**
 * Probe answers (same order as the requests) -> one result per company: the
 * first candidate (in PROBE_ORDER) that answered with a complete feed listing
 * at least one job, else { ats: null }. A feed address is never given to two companies.
 */
export function pickFeeds(requests, responses) {
  const found = new Map();
  const taken = new Set();
  requests.forEach((request, i) => {
    if (!found.has(request.company_id)) found.set(request.company_id, null);
    const key = `${request.ats}:${request.slug}`;
    if (found.get(request.company_id) || taken.has(key)) return;
    const company = { company_id: 0, name: '', ats: request.ats, slug: request.slug, initial: false };
    const [result] = readCompanyFeeds([responses[i] ?? {}], [company], () => false).results;
    if (result.ok && result.ids.length > 0) {
      found.set(request.company_id, { ats: request.ats, slug: request.slug, feed_url: FEED_URLS[request.ats](request.slug) });
      taken.add(key);
    }
  });
  return [...found].map(([company_id, feed]) => ({ company_id, ats: feed?.ats ?? null, slug: feed?.slug ?? null, feed_url: feed?.feed_url ?? null }));
}
