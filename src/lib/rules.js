// Fixed rules: the free first step of the scoring chain. They only reject
// what is clearly outside the criteria. "unknown" never rejects: a posting
// that does not say whether it is remote goes on to the model.
//
// Criteria come from config/criteria.json (see config/criteria.example.json).
import { createMatcher } from './keywords.js';

const EMPLOYMENT_TYPES = ['permanent', 'fixed_term', 'freelance', 'internship', 'working_student', 'other', 'unknown'];
const REMOTE_MODELS = ['remote', 'hybrid', 'onsite', 'unknown'];

function checkedList(criteria, key, allowed) {
  const list = criteria?.[key] ?? [];
  if (!Array.isArray(list)) throw new Error(`criteria.${key} must be a list`);
  const unknown = list.filter((value) => !allowed.includes(value));
  // A typo here would silently switch a rule off.
  if (unknown.length > 0) throw new Error(`criteria.${key}: unknown value(s) ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}`);
  return new Set(list);
}

/**
 * Compiles the criteria once and returns a function
 * job -> { outcome: 'rules_rejected' | 'rules_passed', reasons: [{ rule, detail }] }.
 * All matching rules are reported, not just the first.
 */
export function createRules(criteria) {
  const rejectEmployment = checkedList(criteria, 'reject_employment_types', EMPLOYMENT_TYPES);
  const rejectRemote = checkedList(criteria, 'reject_remote_models', REMOTE_MODELS);
  const excludedInTitle = createMatcher(criteria?.exclude_title_keywords);
  const excludedInText = createMatcher(criteria?.exclude_text_keywords);
  // Location: a posting is rejected only when its location names a place from
  // the foreign list and nothing from the allowed list. "Germany, Spain, UK",
  // "EMEA", "Remote (Europe)" and a location we cannot place ("Neno HQ") pass;
  // "USA", "Canada, USA" and "Hybrid London" do not. For remote postings the
  // location is usually where applicants must live.
  const allowedPlaces = createMatcher(criteria?.location_allowed_keywords);
  const foreignPlaces = createMatcher(criteria?.location_foreign_keywords);
  const salaryMin = criteria?.salary_min_eur_per_year ?? null;
  if (salaryMin !== null && !Number.isFinite(salaryMin)) throw new Error('criteria.salary_min_eur_per_year must be a number');

  return (job) => {
    const reasons = [];
    const title = job.title ?? '';

    if (rejectEmployment.has(job.employment_type)) reasons.push({ rule: 'employment_type', detail: job.employment_type });
    if (rejectRemote.has(job.remote_model)) reasons.push({ rule: 'remote_model', detail: job.remote_model });
    for (const keyword of excludedInTitle(title)) reasons.push({ rule: 'title_keyword', detail: keyword });
    for (const keyword of excludedInText(`${title} ${job.description ?? ''}`)) reasons.push({ rule: 'text_keyword', detail: keyword });

    const location = typeof job.location === 'string' ? job.location : '';
    if (location && allowedPlaces(location).length === 0) {
      const foreign = foreignPlaces(location);
      if (foreign.length > 0) reasons.push({ rule: 'location', detail: foreign.join(', ') });
    }

    // Only a stated yearly EUR maximum below the minimum is "clearly too low".
    const salaryMax = Number(job.salary_max);
    if (salaryMin !== null && job.salary_max != null && job.salary_period === 'year' && job.salary_currency === 'EUR' && salaryMax < salaryMin) {
      reasons.push({ rule: 'salary', detail: `max ${salaryMax} < ${salaryMin}` });
    }

    return { outcome: reasons.length > 0 ? 'rules_rejected' : 'rules_passed', reasons };
  };
}
