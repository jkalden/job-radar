// One job of the Himalayas search API (https://himalayas.app/jobs/api/search)
// -> unified job. Himalayas lists remote jobs only.
//
// Terms (https://himalayas.app/terms, API section, read 2026-12-03):
// - the apply link must stay `applicationLink`, so it is stored unchanged
//   (no URL cleaning, the utm_source=api stays);
// - Himalayas must be named and linked as the source (the digest does that);
// - jobs must be removed once they expire, hence `expires_at`
//   (db function remove_expired_postings).
import { dedupeKey } from './dedupe-key.js';
import { decodeEntities, htmlToText, squash } from './text.js';

// Himalayas' fixed list; "Full Time", "Part Time" and "Other" say nothing about the contract.
const EMPLOYMENT = { Contractor: 'freelance', Intern: 'internship', Temporary: 'fixed_term', Volunteer: 'other' };
const PERIODS = { annual: 'year', yearly: 'year', monthly: 'month', hourly: 'hour' };
const HOME_COUNTRY = 'Germany';
const SHOWN_COUNTRIES = 3;

function isoFromUnixSeconds(value) {
  const seconds = Number(value);
  if (value == null || value === '' || !Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}

function amount(value) {
  const number = Number(value);
  return value != null && value !== '' && Number.isFinite(number) && number > 0 ? Math.round(number) : null;
}

/**
 * Where applicants may live, short enough for a Telegram line:
 * [] -> "Worldwide"; Germany first when listed; long lists end in "+ N more".
 */
export function himalayasLocation(restrictions) {
  const countries = (Array.isArray(restrictions) ? restrictions : []).map((c) => squash(String(c))).filter(Boolean);
  if (countries.length === 0) return 'Worldwide';
  const ordered = countries.includes(HOME_COUNTRY) ? [HOME_COUNTRY, ...countries.filter((c) => c !== HOME_COUNTRY)] : countries;
  const rest = ordered.length - SHOWN_COUNTRIES;
  return ordered.slice(0, SHOWN_COUNTRIES).join(', ') + (rest > 0 ? ` + ${rest} more` : '');
}

function httpsLink(value) {
  const link = squash(String(value ?? ''));
  return /^https:\/\/\S+$/.test(link) ? link : null;
}

/** Returns null when title, link or id is missing. */
export function normalizeHimalayas(raw) {
  const title = squash(decodeEntities(String(raw?.title ?? '')));
  const url = httpsLink(raw?.applicationLink);
  const sourceJobId = httpsLink(raw?.guid);
  if (!title || !url || !sourceJobId) return null;

  const company = squash(decodeEntities(String(raw.companyName ?? '')));
  const salaryMin = amount(raw.minSalary);
  const salaryMax = amount(raw.maxSalary);
  const hasSalary = salaryMin !== null || salaryMax !== null;
  const list = (value) => (Array.isArray(value) ? value : []).map((v) => squash(String(v))).filter(Boolean);
  return {
    source: 'himalayas',
    source_job_id: sourceJobId,
    company: company || null,
    title,
    location: himalayasLocation(raw.locationRestrictions),
    remote_model: 'remote',
    employment_type: EMPLOYMENT[squash(String(raw.employmentType ?? ''))] ?? 'unknown',
    salary_min: salaryMin,
    salary_max: salaryMax,
    salary_currency: hasSalary ? squash(String(raw.currency ?? '')).toUpperCase() || null : null,
    salary_period: hasSalary ? PERIODS[squash(String(raw.salaryPeriod ?? 'annual')).toLowerCase()] ?? null : null,
    url,
    description: htmlToText(raw.description),
    tags: list(raw.categories).map((c) => c.replace(/-/g, ' ')),
    // Himalayas: "when the job was last updated", the closest it has to a publication date.
    posted_at: isoFromUnixSeconds(raw.pubDate),
    expires_at: isoFromUnixSeconds(raw.expiryDate),
    dedupe_key: dedupeKey(company, title) ?? `himalayas:${sourceJobId}`,
  };
}
