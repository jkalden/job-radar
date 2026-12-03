// One entry of the Jobicy Jobs API (https://jobicy.com/api/jobs) -> unified job.
// Jobicy lists remote jobs only; jobGeo says where applicants may live
// ("USA", "Europe", "Anywhere"), it is kept as the location.
import { canonicalUrl } from './canonical-url.js';
import { dedupeKey } from './dedupe-key.js';
import { employmentType } from './normalize.js';
import { decodeEntities, htmlToText, squash } from './text.js';

const PERIODS = { yearly: 'year', annual: 'year', monthly: 'month', hourly: 'hour' };

function isoDate(value) {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function amount(value) {
  const number = Number(value);
  return value != null && value !== '' && Number.isFinite(number) && number > 0 ? Math.round(number) : null;
}

/** Returns null when title, link or id is missing. */
export function normalizeJobicy(raw) {
  const title = squash(decodeEntities(String(raw?.jobTitle ?? '')));
  const url = canonicalUrl(raw?.url);
  const sourceJobId = raw?.id != null ? squash(String(raw.id)) : '';
  if (!title || !url || !sourceJobId) return null;

  const company = squash(decodeEntities(String(raw.companyName ?? '')));
  const salaryMin = amount(raw.salaryMin);
  const salaryMax = amount(raw.salaryMax);
  const hasSalary = salaryMin !== null || salaryMax !== null;
  const list = (value) => (Array.isArray(value) ? value : []).map((v) => squash(decodeEntities(String(v)))).filter(Boolean);
  return {
    source: 'jobicy',
    source_job_id: sourceJobId,
    company: company || null,
    title,
    location: squash(raw.jobGeo) || null,
    remote_model: 'remote',
    employment_type: employmentType(list(raw.jobTypeSlugs).map((s) => s.replace(/-/g, ' '))),
    salary_min: salaryMin,
    salary_max: salaryMax,
    salary_currency: hasSalary ? squash(raw.salaryCurrency).toUpperCase() || null : null,
    salary_period: hasSalary ? PERIODS[squash(raw.salaryPeriod).toLowerCase()] ?? null : null,
    url,
    description: htmlToText(raw.jobDescription),
    tags: [...list(raw.jobIndustry), ...list(raw.jobLevel ? [raw.jobLevel] : [])],
    posted_at: isoDate(raw.pubDate),
    dedupe_key: dedupeKey(company, title) ?? `jobicy:${sourceJobId}`,
  };
}
