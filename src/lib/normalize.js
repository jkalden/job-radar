// Turns a posting from a source into the one format the rest of the
// pipeline works with. Field names are snake_case on purpose: they match the
// Postgres columns, so the n8n Postgres node needs no renaming step.
//
//   source, source_job_id, company, title, location,
//   remote_model     'remote' | 'hybrid' | 'onsite' | 'unknown'
//   employment_type  'permanent' | 'fixed_term' | 'freelance' | 'internship'
//                    | 'working_student' | 'apprenticeship' | 'other' | 'unknown'
//   salary_min, salary_max, salary_currency, salary_period (null if not given)
//   (built with unifiedJob below, which fills the defaults and the dedupe_key)
//   url (canonical), description (plain text), tags, posted_at (ISO), dedupe_key
import { canonicalUrl } from './canonical-url.js';
import { dedupeKey } from './dedupe-key.js';
import { fold, htmlToText, squash } from './text.js';

// Checked in this order per label; patterns run on folded text ("ä" -> "ae").
const EMPLOYMENT_PATTERNS = [
  ['working_student', /werkstudent|working student/],
  ['internship', /praktik|internship|convention de stage/],
  ['freelance', /freelanc|freiberuf|selbststaendig|self-employed|independent contractor/],
  ['other', /minijob|apprentice|ausbildung|trainee|temporary|^contract$/],
  ['permanent', /unbefristet|permanent|indefinite|open-ended|\bcdi\b|onbepaalde tijd|festanstellung/],
  ['fixed_term', /befristet|fixed[- ]term|\bcdd\b/],
];

/**
 * Maps free-text labels ("Unbefristeter arbeitsvertrag", "fulltime fixed term")
 * to one employment type. Labels that say nothing about the contract
 * ("Full Time", "Mid") are ignored; contradicting labels give 'unknown'.
 */
export function employmentType(labels) {
  const found = new Set();
  for (const label of Array.isArray(labels) ? labels : []) {
    const text = fold(label);
    const match = EMPLOYMENT_PATTERNS.find(([, pattern]) => pattern.test(text));
    if (match) found.add(match[0]);
  }
  return found.size === 1 ? [...found][0] : 'unknown';
}

/** A date in any form `Date` reads -> ISO time, or null when empty or unreadable. */
export function isoDate(value) {
  if (value == null || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Unix seconds (number or numeric text) -> ISO time; null for anything else, 0 and below included. */
export function isoFromUnixSeconds(value) {
  const seconds = Number(value);
  return value != null && value !== '' && seconds > 0 ? isoDate(seconds * 1000) : null;
}

/** A salary figure -> a whole positive number, or null. */
export function positiveAmount(value) {
  const number = Number(value);
  return value != null && value !== '' && Number.isFinite(number) && number > 0 ? Math.round(number) : null;
}

const SALARY_PERIODS = { year: 'year', yearly: 'year', annual: 'year', month: 'month', monthly: 'month', hour: 'hour', hourly: 'hour' };

/** A source's period label ("YEAR", "annual", "monthly") -> 'year' | 'month' | 'hour', or null. */
export function salaryPeriod(label) {
  return SALARY_PERIODS[squash(String(label ?? '')).toLowerCase()] ?? null;
}

/**
 * Completes a posting to the unified format: no salary unless given, and the
 * dedupe_key from company and title. Without a company or title there is
 * nothing to match across sources, so the key falls back to `fallbackKey`.
 */
export function unifiedJob(job, fallbackKey = job.source_job_id) {
  return {
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_period: null,
    ...job,
    dedupe_key: dedupeKey(job.company, job.title) ?? fallbackKey,
  };
}

/**
 * One entry of the Arbeitnow job board API -> unified job.
 * Returns null when title, link or id is missing: such an entry cannot be
 * stored or linked. The caller counts these.
 */
export function normalizeArbeitnow(raw) {
  const title = squash(raw?.title);
  const url = canonicalUrl(raw?.url);
  const sourceJobId = squash(raw?.slug);
  if (!title || !url || !sourceJobId) return null;

  const company = squash(raw.company_name);
  return unifiedJob({
    source: 'arbeitnow',
    source_job_id: sourceJobId,
    company: company || null,
    title,
    location: squash(raw.location) || null,
    // `remote: false` only means "not flagged as remote"; it can still be hybrid.
    remote_model: raw.remote === true ? 'remote' : 'unknown',
    employment_type: employmentType(raw.job_types),
    url,
    description: htmlToText(raw.description),
    tags: (Array.isArray(raw.tags) ? raw.tags : []).map(squash).filter(Boolean),
    posted_at: isoFromUnixSeconds(raw.created_at),
  }, `arbeitnow:${sourceJobId}`);
}
