// One entry of the Jobicy Jobs API (https://jobicy.com/api/jobs) -> unified job.
// Jobicy lists remote jobs only; jobGeo says where applicants may live
// ("USA", "Europe", "Anywhere"), it is kept as the location.
import { canonicalUrl } from './canonical-url.js';
import { employmentType, isoDate, positiveAmount, salaryPeriod, unifiedJob } from './normalize.js';
import { decodeEntities, htmlToText, squash } from './text.js';

/** Returns null when title, link or id is missing. */
export function normalizeJobicy(raw) {
  const title = squash(decodeEntities(String(raw?.jobTitle ?? '')));
  const url = canonicalUrl(raw?.url);
  const sourceJobId = raw?.id != null ? squash(String(raw.id)) : '';
  if (!title || !url || !sourceJobId) return null;

  const company = squash(decodeEntities(String(raw.companyName ?? '')));
  const salaryMin = positiveAmount(raw.salaryMin);
  const salaryMax = positiveAmount(raw.salaryMax);
  const hasSalary = salaryMin !== null || salaryMax !== null;
  const list = (value) => (Array.isArray(value) ? value : []).map((v) => squash(decodeEntities(String(v)))).filter(Boolean);
  return unifiedJob({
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
    salary_period: hasSalary ? salaryPeriod(raw.salaryPeriod) : null,
    url,
    description: htmlToText(raw.jobDescription),
    tags: [...list(raw.jobIndustry), ...list(raw.jobLevel ? [raw.jobLevel] : [])],
    posted_at: isoDate(raw.pubDate),
  }, `jobicy:${sourceJobId}`);
}
