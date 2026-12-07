// Company job feeds of the watchlist: Personio (XML) and the public job board
// interfaces of Greenhouse, Ashby and Recruitee (JSON). Each lists all open
// positions of one company, so a position missing from a complete feed is a
// closing signal. Pure functions, no n8n globals.
//
// Interfaces (public, no key; robots.txt checked 2026-12-07):
//   greenhouse  https://boards-api.greenhouse.io/v1/boards/<token>/jobs?content=true
//   ashby       https://api.ashbyhq.com/posting-api/job-board/<org>?includeCompensation=true
//   recruitee   https://<slug>.recruitee.com/api/offers/
import { dedupeKey } from './dedupe-key.js';
import { normalizePersonio, parsePersonioXml } from './personio.js';
import { htmlToText, squash } from './text.js';

export const FEED_URLS = {
  personio: (slug) => `https://${slug}.jobs.personio.de/xml?language=de`,
  greenhouse: (slug) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`,
  ashby: (slug) => `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`,
  recruitee: (slug) => `https://${slug}.recruitee.com/api/offers/`,
};

function iso(value) {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

function httpsUrl(value) {
  const url = squash(String(value ?? ''));
  return /^https:\/\/\S+$/.test(url) ? url : null;
}

function base(company, ats, id, fields) {
  const title = squash(fields.title);
  return {
    source: 'watchlist',
    source_job_id: `${ats}:${company.slug}:${id}`,
    company: company.name,
    title,
    location: squash(fields.location) || null,
    remote_model: fields.remote_model ?? 'unknown',
    employment_type: fields.employment_type ?? 'unknown',
    salary_min: fields.salary_min ?? null,
    salary_max: fields.salary_max ?? null,
    salary_currency: fields.salary_currency ?? null,
    salary_period: fields.salary_period ?? null,
    url: fields.url,
    description: fields.description ?? '',
    tags: (fields.tags ?? []).map(squash).filter(Boolean),
    posted_at: iso(fields.posted_at),
    initial_load: Boolean(company.initial),
    dedupe_key: dedupeKey(company.name, title) ?? `${ats}:${company.slug}:${id}`,
  };
}

const ASHBY_EMPLOYMENT = { FullTime: 'permanent', PartTime: 'permanent', Intern: 'internship', Contract: 'freelance', Temporary: 'fixed_term' };
const ASHBY_REMOTE = { Remote: 'remote', Hybrid: 'hybrid', OnSite: 'onsite' };
const RECRUITEE_EMPLOYMENT = [
  [/internship/, 'internship'], [/freelance|contract/, 'freelance'], [/temporary|fixed/, 'fixed_term'], [/permanent/, 'permanent'],
];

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
            salary_min: Number(salary.min) > 0 ? Math.round(Number(salary.min)) : null,
            salary_max: Number(salary.max) > 0 ? Math.round(Number(salary.max)) : null,
            salary_currency: salary.currency ? String(salary.currency).toUpperCase() : null,
            salary_period: { year: 'year', month: 'month', hour: 'hour' }[salary.period] ?? null,
            url: httpsUrl(o.careers_url),
            description: [htmlToText(o.description), htmlToText(o.requirements)].filter(Boolean).join('\n\n'),
            tags: [o.department, /parttime/.test(code) && !/fulltime/.test(code) ? 'Teilzeit' : null],
            posted_at: o.published_at,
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
export function readCompanyFeeds(responses, companies, inScope) {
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
    for (const { job } of parsed.items) {
      if (!job.title || !job.url) continue;
      const { in_scope: isInScope, matched } = inScope(job);
      if (isInScope) jobs.push({ ...job, scope_keywords: matched });
    }
    return { company_id: company.company_id, prefix, ok: true, error: null, ids: parsed.items.map((item) => `${prefix}${item.id}`) };
  });
  return { jobs, results };
}
