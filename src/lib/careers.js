// Career pages of the watchlist: one page that lists a company's openings
// (own website, join.com, Breezy, Personio's HTML page, ...). The radar reads
// the list of job links; a link that is new is fetched once and read from its
// schema.org JobPosting data (JSON-LD), or from the page text when there is none.
// A link that leaves the list counts as a closing signal, never the detail page.
// Pure functions, no n8n globals.
import { hostOf } from './canonical-url.js';
import { isoDate, positiveAmount, salaryPeriod, unifiedJob } from './normalize.js';
import { decodeEntities, htmlToText, squash } from './text.js';

const JOB_PATH = /\/(job|jobs|stellen|stelle|stellenangebote|karriere|career|careers|position|positions|vacancies|o|p)\/[^/?#]+/i;
const SKIP = /\.(pdf|jpe?g|png|gif|svg|webp|zip|docx?)$|^(mailto|tel|javascript):/i;
// A title that names a person ("(m/w/d)") or a role word: enough to treat a page without JSON-LD as a posting.
const JOB_TITLE = /\((?:[mwfdx]\s*\/\s*){1,3}[mwfdx]\)|\b(gn|all genders|m\/w\/d|w\/m\/d|f\/m\/d)\b|engineer|entwickler|developer|manager|spezialist|specialist|consultant|architekt|architect|analyst|automat/i;

const URL_PARTS = /^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i;

/** Resolves a link against the page address without the URL class (the Code node sandbox has none). */
function absolute(href, pageUrl) {
  const base = URL_PARTS.exec(pageUrl);
  if (!base) return null;
  const raw = decodeEntities(href).replace(/#.*$/, '');
  let full;
  if (/^https?:\/\//i.test(raw)) full = raw;
  else if (raw.startsWith('//')) full = `${base[1]}:${raw}`;
  else if (raw.startsWith('/')) full = `${base[1]}://${base[2]}${raw}`;
  else if (raw.startsWith('?')) full = `${base[1]}://${base[2]}${base[3]}${raw}`;
  else full = `${base[1]}://${base[2]}${base[3].replace(/[^/]*$/, '')}${raw}`;
  const parts = URL_PARTS.exec(full);
  if (!parts) return null;
  const segments = [];
  for (const segment of parts[3].split('/')) {
    if (segment === '..') segments.pop();
    else if (segment !== '.') segments.push(segment);
  }
  const pathname = segments.join('/') || '/';
  return { protocol: `${parts[1].toLowerCase()}:`, host: parts[2].toLowerCase(), pathname, href: `${parts[1].toLowerCase()}://${parts[2].toLowerCase()}${pathname}${parts[4] ?? ''}` };
}

/**
 * Job links on a career list page: same host, and either below the list
 * page's own path or in a typical job path ("/job/123", "/p/abc").
 * @returns absolute URLs without fragment, sorted, each once
 */
export function findJobLinks(html, pageUrl) {
  const page = absolute(pageUrl, pageUrl);
  if (!page) return [];
  const listPath = page.pathname.replace(/\/+$/, '');
  const links = new Set();
  for (const match of String(html ?? '').matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) {
    const href = match[1].trim();
    if (!href || href.startsWith('#') || SKIP.test(href)) continue;
    const url = absolute(href, pageUrl);
    if (!url || !/^https?:$/.test(url.protocol) || url.host !== page.host) continue;
    const path = url.pathname.replace(/\/+$/, '');
    if (path === listPath) continue;
    const below = listPath !== '' && path.startsWith(`${listPath}/`);
    if (below || JOB_PATH.test(path)) links.add(url.href);
  }
  return [...links].sort();
}

function jobPostings(html) {
  const found = [];
  for (const match of String(html ?? '').matchAll(/<script[^>]*application\/ld\+json[^>]*>([^]*?)<\/script>/gi)) {
    let data;
    try {
      data = JSON.parse(match[1].trim());
    } catch {
      continue;
    }
    const nodes = [].concat(data).flatMap((d) => [].concat(d?.['@graph'] ?? d));
    for (const node of nodes) if ([].concat(node?.['@type']).includes('JobPosting')) found.push(node);
  }
  return found;
}

const SCHEMA_EMPLOYMENT = [
  [/INTERN/, 'internship'], [/CONTRACTOR/, 'freelance'], [/TEMPORARY/, 'fixed_term'],
];

function place(posting) {
  const locations = [].concat(posting.jobLocation ?? []).map((l) => {
    const a = l?.address ?? {};
    return typeof a === 'string' ? a : [a.addressLocality, a.addressRegion, a.addressCountry?.name ?? a.addressCountry].filter(Boolean).join(', ');
  });
  const applicants = [].concat(posting.applicantLocationRequirements ?? []).map((r) => r?.name).filter(Boolean);
  return squash([...locations, ...applicants].filter(Boolean).join('; '));
}

/** schema.org baseSalary ({ currency, value: { minValue, maxValue, unitText } }) -> salary fields, {} when incomplete. */
export function schemaSalary(baseSalary) {
  const value = baseSalary?.value ?? {};
  const unit = String(value.unitText ?? '').toUpperCase();
  // Some sites give a yearly salary in thousands ("75" for 75,000 EUR).
  const scale = (v) => (unit === 'YEAR' && v > 0 && v < 1000 ? v * 1000 : v);
  const min = scale(Number(value.minValue ?? value.value));
  const max = scale(Number(value.maxValue ?? value.value));
  const period = salaryPeriod(unit);
  if (!period || !(min > 0 || max > 0)) return {};
  return {
    salary_min: positiveAmount(min),
    salary_max: positiveAmount(max),
    salary_currency: baseSalary?.currency ? String(baseSalary.currency).toUpperCase() : null,
    salary_period: period,
  };
}

/** A schema.org JobPosting -> the fields of a unified job it states. */
export function jobPostingFields(posting) {
  const types = [].concat(posting.employmentType ?? []).map((t) => String(t).toUpperCase());
  const onlyPart = types.length > 0 && types.every((t) => t === 'PART_TIME');
  return {
    title: squash(decodeEntities(String(posting.title ?? ''))),
    description: htmlToText(String(posting.description ?? '')),
    location: place(posting),
    remote_model: String(posting.jobLocationType ?? '').toUpperCase() === 'TELECOMMUTE' ? 'remote' : 'unknown',
    employment_type: SCHEMA_EMPLOYMENT.find(([pattern]) => types.some((t) => pattern.test(t)))?.[1] ?? 'unknown',
    tags: [onlyPart ? 'Teilzeit' : null, types.includes('FULL_TIME') && types.includes('PART_TIME') ? 'Voll- oder Teilzeit' : null],
    posted_at: posting.datePosted,
    ...schemaSalary(posting.baseSalary),
  };
}

/**
 * One fetched detail page -> unified job, or null when the page is not a job
 * posting (no JobPosting data and no job title).
 * @param company { company_id, name, initial }
 */
export function jobFromDetail(html, url, company) {
  const prefix = `careers:${company.company_id}:`;
  const [posting] = jobPostings(html);
  let fields;
  if (posting) {
    fields = jobPostingFields(posting);
  } else {
    const heading = /<h1\b[^>]*>([^]*?)<\/h1>/i.exec(html)?.[1] ?? /<title\b[^>]*>([^]*?)<\/title>/i.exec(html)?.[1] ?? '';
    const title = squash(htmlToText(heading));
    if (!title || !JOB_TITLE.test(title)) return null;
    const main = /<main\b[^>]*>([^]*?)<\/main>/i.exec(html)?.[1] ?? /<body\b[^>]*>([^]*?)<\/body>/i.exec(html)?.[1] ?? html;
    fields = { title, description: htmlToText(main).slice(0, 20000), location: '', remote_model: 'unknown', employment_type: 'unknown', tags: [] };
  }
  if (!fields.title) return null;
  return unifiedJob({
    ...fields,
    source: 'watchlist',
    source_job_id: `${prefix}${url}`,
    company: company.name,
    location: fields.location || null,
    url,
    tags: fields.tags.filter(Boolean),
    posted_at: isoDate(fields.posted_at),
    initial_load: Boolean(company.initial),
  });
}

/** Most detail pages one run fetches: the run holds them all in memory (about 0.4 MB each as text, several times that on the heap). */
export const MAX_NEW_DETAIL_PAGES = 400;

/**
 * The detail pages to fetch in this run: the links nobody has seen yet, at most `limit`, taken
 * in turns from each company so one site with a flood of links cannot starve the others. What is
 * left over is fetched in the next runs, once these are saved (as job or as scope reject).
 * shortcut: a company's first load (`initial`) is spread over several days too, so postings
 * found on a later day count as new; upgrade if a new company with hundreds of links is added.
 * @param pages one { ok, company_id, prefix, links } per company ("Find job links")
 * @param known Set of source_job_ids the radar has or has judged
 * @param companies Map company_id -> { name, initial }
 */
export function newDetailPages(pages, known, companies, limit = MAX_NEW_DETAIL_PAGES) {
  const queues = pages.filter((page) => page.ok).map((page) => {
    const company = companies.get(page.company_id);
    return page.links
      .filter((url) => !known.has(`${page.prefix}${url}`))
      .map((url) => ({ company_id: page.company_id, name: company.name, initial: company.initial, url }));
  });
  const out = [];
  for (let round = 0; out.length < limit && queues.some((q) => q.length > round); round++) {
    for (const q of queues) if (round < q.length && out.length < limit) out.push(q[round]);
  }
  return out;
}

/** Reason saved with a fetched page that is no job posting; db/queries/weekly-report.sql leaves it out. */
export const NOT_A_POSTING = 'keine Stelle erkannt';

/**
 * The detail pages of one run (in the order of `requests`) -> the jobs and, for a
 * page that loaded but is no posting, a reject with NOT_A_POSTING. Saved as a scope
 * reject, it is not fetched again for about two weeks (db/queries/known-postings.sql).
 * A failed request is neither: it is tried again in the next run.
 */
export function readDetailPages(pages, requests) {
  const jobs = [];
  const rejects = [];
  pages.forEach((page, i) => {
    const request = requests[i];
    if (!request || page.error || typeof page.data !== 'string') return;
    const job = jobFromDetail(page.data, request.url, request);
    if (job) jobs.push(job);
    else rejects.push({ source: 'watchlist', source_job_id: `careers:${request.company_id}:${request.url}`, title: '', company: request.name ?? null, url: request.url, reason: NOT_A_POSTING });
  });
  return { jobs, rejects };
}

const ATS_LINK = /\bhref\s*=\s*["'](https:\/\/(?:[a-z0-9-]+\.jobs\.personio\.(?:de|com)|(?:job-boards(?:\.eu)?|boards)\.greenhouse\.io\/[a-z0-9_-]+|jobs\.ashbyhq\.com\/[a-z0-9_.-]+|[a-z0-9-]+\.recruitee\.com|[a-z0-9-]+\.career\.softgarden\.de|(?!(?:www|app)\.)[a-z0-9-]+(?:\.[a-z]{2})?\.teamtailor\.com|(?!www\.)[a-z0-9-]+\.dvinci(?:-hr\.com|\.de)|apply\.workable\.com\/(?!j\/|api\/)[a-z0-9_-]+|jobs(?:\.eu)?\.lever\.co\/[a-z0-9_.-]+)[^"']*)["']/i;

/** The first link on a career page to a known ATS ("Alle Stellen bei Personio"), or null. */
export function embeddedAtsLink(html) {
  return ATS_LINK.exec(String(html ?? ''))?.[1] ?? null;
}

/**
 * List pages of one run -> per company the job links, and the result for
 * save_feed_results. A page without any job link is not counted as complete:
 * a changed page layout must not close every posting.
 * @param responses [{ data } | { error }] in the order of `companies`
 * @param companies [{ company_id, name, feed_url, initial }]
 */
export function readCareerPages(responses, companies) {
  return companies.map((company, i) => {
    const response = responses[i] ?? {};
    const prefix = `careers:${company.company_id}:`;
    const fail = (error) => ({ company_id: company.company_id, prefix, ok: false, error: String(error).slice(0, 300), ids: [], links: [] });
    if (response.error) return fail(response.error.message ?? response.error);
    if (typeof response.data !== 'string' || !/<a\b/i.test(response.data)) return fail('answer is not an HTML page with links');
    // The page points to an ATS: its interface is the better list; nothing from this page is counted.
    const ats = embeddedAtsLink(response.data);
    if (ats && hostOf(ats) !== hostOf(company.feed_url)) return { ...fail(`career page points to ${ats}`), switch_to: ats };
    const links = findJobLinks(response.data, company.feed_url);
    if (links.length === 0) return fail('no job links found on the career page (layout changed, or no openings)');
    return { company_id: company.company_id, prefix, ok: true, error: null, ids: links.map((l) => `${prefix}${l}`), links };
  });
}
