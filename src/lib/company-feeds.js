// Company job feeds of the watchlist: Personio (XML), Teamtailor (RSS) and the
// public JSON feeds of Greenhouse, Ashby, Recruitee, softgarden, d.vinci,
// Workable and Lever. Each lists all open positions of one company, so a
// position missing from a complete feed is a closing signal. Pure functions,
// no n8n globals.
//
// Interfaces (public, no key; robots.txt checked 2026-12-07):
//   greenhouse  https://boards-api.greenhouse.io/v1/boards/<token>/jobs?content=true
//   ashby       https://api.ashbyhq.com/posting-api/job-board/<org>?includeCompensation=true
//   recruitee   https://<slug>.recruitee.com/api/offers/
// Added after reading documentation, terms and robots.txt on 2026-12-23:
//   softgarden  https://<slug>.career.softgarden.de/jobs.feed.json
//   teamtailor  https://<slug>.teamtailor.com/jobs.rss
//   dvinci      https://<host>/jobPublication/list.json
//   workable    https://www.workable.com/api/accounts/<slug>?details=true (once a day, see company-feeds.sql)
//   lever       https://api.lever.co/v0/postings/<slug>?mode=json, "eu/<slug>" on api.eu.lever.co
import { jobPostingFields, schemaSalary } from './careers.js';
import { employmentType, isoDate, positiveAmount, salaryPeriod, unifiedJob } from './normalize.js';
import { field, normalizePersonio, parsePersonioXml } from './personio.js';
import { keepInScope } from './scope.js';
import { htmlToText, squash } from './text.js';

// shortcut: one page of Teamtailor's feed; a company with more open jobs fails as incomplete, read further pages (offset) then.
const TEAMTAILOR_MAX = 200;

export const FEED_URLS = {
  personio: (slug) => `https://${slug}.jobs.personio.de/xml?language=de`,
  greenhouse: (slug) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`,
  ashby: (slug) => `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`,
  recruitee: (slug) => `https://${slug}.recruitee.com/api/offers/`,
  softgarden: (slug) => `https://${slug}.career.softgarden.de/jobs.feed.json`,
  teamtailor: (slug) => `https://${slug}.teamtailor.com/jobs.rss?per_page=${TEAMTAILOR_MAX}`,
  dvinci: (host) => `https://${host}/jobPublication/list.json?maxCacheAge=3600`,
  workable: (slug) => `https://www.workable.com/api/accounts/${slug}?details=true`,
  lever: (slug) => `https://api.${slug.startsWith('eu/') ? 'eu.' : ''}lever.co/v0/postings/${slug.replace(/^eu\//, '')}?mode=json`,
};

function httpsUrl(value) {
  const url = squash(String(value ?? ''));
  return /^https:\/\/\S+$/.test(url) ? url : null;
}

function base(company, ats, id, fields) {
  return unifiedJob({
    ...fields,
    source: 'watchlist',
    source_job_id: `${ats}:${company.slug}:${id}`,
    company: company.name,
    title: squash(fields.title),
    location: squash(fields.location) || null,
    remote_model: fields.remote_model ?? 'unknown',
    employment_type: fields.employment_type ?? 'unknown',
    description: fields.description ?? '',
    tags: (fields.tags ?? []).map(squash).filter(Boolean),
    posted_at: isoDate(fields.posted_at),
    initial_load: Boolean(company.initial),
  });
}

const ASHBY_EMPLOYMENT = { FullTime: 'permanent', PartTime: 'permanent', Intern: 'internship', Contract: 'freelance', Temporary: 'fixed_term' };
const ASHBY_REMOTE = { Remote: 'remote', Hybrid: 'hybrid', OnSite: 'onsite' };
const RECRUITEE_EMPLOYMENT = [
  [/internship/, 'internship'], [/freelance|contract/, 'freelance'], [/temporary|fixed/, 'fixed_term'], [/permanent/, 'permanent'],
];

// "none" is also what an employer leaves unset, so only the two clear values count.
const TEAMTAILOR_REMOTE = { fully: 'remote', hybrid: 'hybrid' };
const LEVER_REMOTE = { remote: 'remote', hybrid: 'hybrid', 'on-site': 'onsite', onsite: 'onsite' };

/** 'Teilzeit' when a working-time label names part-time and nothing names full-time, else null. */
function partTimeTag(labels) {
  const text = labels.filter(Boolean).join(' ');
  return /part[\s_-]?time|teilzeit/i.test(text) && !/full[\s_-]?time|vollzeit/i.test(text) ? 'Teilzeit' : null;
}

const joined = (parts) => parts.map((part) => String(part ?? '').trim()).filter(Boolean).join('\n\n');

/** Parses one answer. Returns { complete, items: [{ id, job }] } or { complete: false }. */
const PARSERS = {
  personio(text, company) {
    const { complete, positions } = parsePersonioXml(text);
    if (!complete) return { complete: false };
    const context = { slug: company.slug, company: company.name, initialLoad: company.initial };
    return { complete, items: positions.map((p) => ({ id: p.id, job: normalizePersonio(p, context) })) };
  },
  greenhouse(text, company) {
    const body = JSON.parse(text);
    if (!Array.isArray(body?.jobs)) return { complete: false };
    return {
      complete: true,
      items: body.jobs.map((j) => ({
        id: String(j.id),
        job: base(company, 'greenhouse', j.id, {
          title: j.title,
          location: j.location?.name,
          url: httpsUrl(j.absolute_url),
          description: htmlToText(j.content),
          tags: (j.departments ?? []).map((d) => d?.name),
          posted_at: j.first_published ?? j.updated_at,
        }),
      })),
    };
  },
  ashby(text, company) {
    const body = JSON.parse(text);
    if (!Array.isArray(body?.jobs)) return { complete: false };
    return {
      complete: true,
      items: body.jobs.filter((j) => j.isListed !== false).map((j) => ({
        id: String(j.id),
        job: base(company, 'ashby', j.id, {
          title: j.title,
          location: [j.location, ...(j.secondaryLocations ?? []).map((l) => l?.location)].filter(Boolean).join(', '),
          remote_model: ASHBY_REMOTE[j.workplaceType] ?? (j.isRemote ? 'remote' : 'unknown'),
          employment_type: ASHBY_EMPLOYMENT[j.employmentType] ?? 'unknown',
          url: httpsUrl(j.jobUrl),
          description: String(j.descriptionPlain ?? '').trim() || htmlToText(j.descriptionHtml),
          tags: [j.department, j.team, j.employmentType === 'PartTime' ? 'Teilzeit' : null, j.compensation?.compensationTierSummary],
          posted_at: j.publishedAt,
        }),
      })),
    };
  },
  recruitee(text, company) {
    const body = JSON.parse(text);
    if (!Array.isArray(body?.offers)) return { complete: false };
    return {
      complete: true,
      items: body.offers.filter((o) => !o.status || o.status === 'published').map((o) => {
        const code = String(o.employment_type_code ?? '');
        const remote = o.remote && !o.hybrid && !o.on_site ? 'remote' : o.on_site && !o.remote && !o.hybrid ? 'onsite' : o.hybrid && !o.remote && !o.on_site ? 'hybrid' : 'unknown';
        const salary = o.salary ?? {};
        return {
          id: String(o.id),
          job: base(company, 'recruitee', o.id, {
            title: o.title,
            location: [o.location, o.country].filter(Boolean).join(', '),
            remote_model: remote,
            employment_type: RECRUITEE_EMPLOYMENT.find(([pattern]) => pattern.test(code))?.[1] ?? 'unknown',
            salary_min: positiveAmount(salary.min),
            salary_max: positiveAmount(salary.max),
            salary_currency: salary.currency ? String(salary.currency).toUpperCase() : null,
            salary_period: salaryPeriod(salary.period),
            url: httpsUrl(o.careers_url),
            description: [htmlToText(o.description), htmlToText(o.requirements)].filter(Boolean).join('\n\n'),
            tags: [o.department, /parttime/.test(code) && !/fulltime/.test(code) ? 'Teilzeit' : null],
            posted_at: o.published_at,
          }),
        };
      }),
    };
  },
  softgarden(text, company) {
    const body = JSON.parse(text);
    const items = body?.dataFeedElement;
    if (!Array.isArray(items) || body.numberOfItems !== items.length) return { complete: false };
    return {
      complete: true,
      items: items.map(({ item }) => {
        const id = item?.identifier?.value;
        return { id: String(id), job: base(company, 'softgarden', id, { ...jobPostingFields(item ?? {}), url: httpsUrl(item?.url) }) };
      }),
    };
  },
  teamtailor(text, company) {
    const items = text.split('<item>').slice(1);
    if (!/<rss[\s>]/.test(text) || !/<\/rss>\s*$/.test(text) || items.length >= TEAMTAILOR_MAX) return { complete: false };
    return {
      complete: true,
      items: items.map((item) => {
        const id = field(item, 'guid');
        const places = item.split('<tt:location>').slice(1).map((l) => [field(l, 'tt:city') || field(l, 'tt:name'), field(l, 'tt:country')].filter(Boolean).join(', '));
        return {
          id,
          job: base(company, 'teamtailor', id, {
            title: field(item, 'title'),
            location: places.join('; '),
            remote_model: TEAMTAILOR_REMOTE[field(item, 'remoteStatus')],
            url: httpsUrl(field(item, 'link')),
            description: htmlToText(field(item, 'description')),
            tags: [field(item, 'tt:department'), field(item, 'tt:role')],
            posted_at: field(item, 'pubDate'),
          }),
        };
      }),
    };
  },
  dvinci(text, company) {
    const body = JSON.parse(text);
    if (!Array.isArray(body)) return { complete: false };
    return {
      complete: true,
      items: body.map((p) => {
        const opening = p.jobOpening ?? {};
        const contract = opening.contractPeriod ?? {};
        return {
          id: String(p.id),
          job: base(company, 'dvinci', p.id, {
            title: p.position,
            location: (opening.locations ?? []).map((l) => [l?.name, l?.country?.name].filter(Boolean).join(', ')).join('; ') || opening.location,
            employment_type: /^LIMITED/i.test(contract.internalName ?? '') ? 'fixed_term' : /^UNLIMITED/i.test(contract.internalName ?? '') ? 'permanent' : employmentType([contract.name]),
            url: httpsUrl(p.jobPublicationURL) ?? httpsUrl(p.applicationFormURL),
            description: joined([p.introduction, p.tasks, p.profile, p.weOffer, p.closingText].map(htmlToText)),
            tags: [opening.department, partTimeTag((opening.workingTimes ?? []).flatMap((t) => [t?.internalName, t?.name]))],
            posted_at: p.startDate ?? opening.createdDate,
            ...schemaSalary(opening.salary),
          }),
        };
      }),
    };
  },
  workable(text, company) {
    const body = JSON.parse(text);
    if (!Array.isArray(body?.jobs)) return { complete: false };
    return {
      complete: true,
      items: body.jobs.map((j) => ({
        id: String(j.shortcode),
        job: base(company, 'workable', j.shortcode, {
          title: j.title,
          location: (j.locations?.length ? j.locations : [j]).map((l) => [l?.city, l?.country].filter(Boolean).join(', ')).join('; '),
          remote_model: j.telecommuting === true ? 'remote' : 'unknown',
          employment_type: employmentType([j.employment_type]),
          url: httpsUrl(j.url),
          description: htmlToText(j.description),
          tags: [j.department, partTimeTag([j.employment_type])],
          posted_at: j.published_on,
        }),
      })),
    };
  },
  lever(text, company) {
    const body = JSON.parse(text);
    if (!Array.isArray(body)) return { complete: false };
    return {
      complete: true,
      items: body.map((p) => {
        const { commitment, department, location, allLocations } = p.categories ?? {};
        const range = p.salaryRange ?? {};
        // "per-year-salary", "per-month-salary", "per-hour-wage"
        const period = salaryPeriod(/year|month|hour/.exec(range.interval ?? '')?.[0]);
        return {
          id: String(p.id),
          job: base(company, 'lever', p.id, {
            title: p.text,
            location: (allLocations?.length ? allLocations : [location]).filter(Boolean).join('; '),
            remote_model: LEVER_REMOTE[p.workplaceType],
            employment_type: employmentType([commitment]),
            ...(period && {
              salary_min: positiveAmount(range.min),
              salary_max: positiveAmount(range.max),
              salary_currency: range.currency ? String(range.currency).toUpperCase() : null,
              salary_period: period,
            }),
            url: httpsUrl(p.hostedUrl),
            description: joined([p.descriptionPlain, ...(p.lists ?? []).map((l) => joined([l?.text, htmlToText(l?.content)])), p.additionalPlain]),
            tags: [department, partTimeTag([commitment])],
            posted_at: p.createdAt,
          }),
        };
      }),
    };
  },
};

/**
 * The HTTP answers of one run, in the order of the watchlist rows.
 * @param responses [{ data } | { error }] - the answer as text, or the request error
 * @param companies [{ company_id, name, ats, slug, initial }]
 * @param inScope   market scope filter
 * @returns { jobs, results } - jobs in scope; per company { company_id, prefix, ok, error, ids } for save_feed_results
 */
export function readCompanyFeeds(responses, companies, inScope, rejects = null) {
  const jobs = [];
  const results = companies.map((company, i) => {
    const response = responses[i] ?? {};
    const prefix = `${company.ats}:${company.slug}:`;
    const fail = (error) => ({ company_id: company.company_id, prefix, ok: false, error: String(error).slice(0, 300), ids: [] });
    const parse = PARSERS[company.ats];
    if (!parse) return fail(`unknown feed type ${company.ats}`);
    if (response.error) return fail(response.error.message ?? response.error);
    let parsed;
    try {
      parsed = parse(typeof response.data === 'string' ? response.data : JSON.stringify(response.data ?? response), company);
    } catch (error) {
      return fail(`answer is not a ${company.ats} feed: ${error.message}`);
    }
    if (!parsed.complete) return fail(`answer is not a complete ${company.ats} feed`);
    jobs.push(...keepInScope(parsed.items.map(({ job }) => job).filter((job) => job.title && job.url), inScope, rejects));
    return { company_id: company.company_id, prefix, ok: true, error: null, ids: parsed.items.map((item) => `${prefix}${item.id}`) };
  });
  return { jobs, results };
}
