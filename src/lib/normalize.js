// Turns a posting from a source into the one format the rest of the
// pipeline works with. Field names are snake_case on purpose: they match the
// Postgres columns, so the n8n Postgres node needs no renaming step.
//
//   source, source_job_id, company, title, location,
//   remote_model     'remote' | 'hybrid' | 'onsite' | 'unknown'
//   employment_type  'permanent' | 'fixed_term' | 'freelance' | 'internship'
//                    | 'working_student' | 'other' | 'unknown'
//   salary_min, salary_max, salary_currency, salary_period (null if not given)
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

function isoFromUnixSeconds(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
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
  return {
    source: 'arbeitnow',
    source_job_id: sourceJobId,
    company: company || null,
    title,
    location: squash(raw.location) || null,
    // `remote: false` only means "not flagged as remote"; it can still be hybrid.
    remote_model: raw.remote === true ? 'remote' : 'unknown',
    employment_type: employmentType(raw.job_types),
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_period: null,
    url,
    description: htmlToText(raw.description),
    tags: (Array.isArray(raw.tags) ? raw.tags : []).map(squash).filter(Boolean),
    posted_at: isoFromUnixSeconds(raw.created_at),
    // Without a company there is nothing to match across sources.
    dedupe_key: dedupeKey(company, title) ?? `arbeitnow:${sourceJobId}`,
  };
}
