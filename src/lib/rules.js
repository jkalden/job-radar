// Fixed rules: the free first step of the scoring chain. They only reject
// what is clearly outside the criteria. "unknown" never rejects: a posting
// that does not say whether it is remote goes on to the model.
//
// Criteria come from config/criteria.json (see config/criteria.example.json).
import { createMatcher } from './keywords.js';
import { fold } from './text.js';
import { weeklyOfficeDays, workSchedule } from './work-terms.js';

const EMPLOYMENT_TYPES = ['permanent', 'fixed_term', 'freelance', 'internship', 'working_student', 'apprenticeship', 'other', 'unknown'];

// "Remote (DE)", "Remote DE", "DE-weit": the country code in capitals, never the word "de".
const GERMANY_CODE = /(^|[^\p{L}])DE(?!\p{L})/u;
// Words that say how, not where: "Remote", "Hybrid", "100 % Homeoffice" name no place.
const NO_PLACE = /\b(remote|home\s?office|hybrid|ortsunabhaengig|mobile?s?|arbeiten|work|from|vollzeit|teilzeit|full[\s-]?time|on[\s-]?site)\b/g;

const placeMatchers = new WeakMap();

/**
 * What a posting's location field says about where the candidate may work:
 *   'germany'  names Germany or a German place (wins over any other country)
 *   'region'   names a region only, e.g. "EMEA": from Germany possible, not certain
 *   'foreign'  names other countries or foreign cities only
 *   'unknown'  names a place the lists do not know (e.g. "Erftstadt")
 *   'none'     names no place at all ("Remote", empty)
 */
export function placeOf(location, criteria) {
  const text = typeof location === 'string' ? location : '';
  if (!fold(text).replace(NO_PLACE, '').replace(/[^a-z]/g, '')) return 'none';
  let m = placeMatchers.get(criteria ?? placeMatchers);
  if (!m) {
    m = {
      allowed: createMatcher(criteria?.location_allowed_keywords),
      region: createMatcher(criteria?.location_region_keywords),
      foreign: createMatcher(criteria?.location_foreign_keywords),
    };
    if (criteria && typeof criteria === 'object') placeMatchers.set(criteria, m);
  }
  if (GERMANY_CODE.test(text) || m.allowed(text).length > 0) return 'germany';
  if (m.region(text).length > 0) return 'region';
  if (m.foreign(text).length > 0) return 'foreign';
  return 'unknown';
}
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
  // the foreign list and nothing German or regional (see placeOf). "Germany,
  // Spain, UK", "EMEA", "Remote (DE)" and a place we cannot place ("Neno HQ")
  // pass; "USA", "Canada, USA" and "Hybrid London" do not. For remote postings
  // the location is usually where applicants must live.
  const foreignPlaces = createMatcher(criteria?.location_foreign_keywords);
  const salaryMin = criteria?.salary_min_eur_per_year ?? null;
  if (salaryMin !== null && !Number.isFinite(salaryMin)) throw new Error('criteria.salary_min_eur_per_year must be a number');
  const rejectPartTimeOnly = criteria?.reject_part_time_only === true;
  const rejectWeeklyOfficeDays = criteria?.reject_weekly_office_days === true;

  return (job) => {
    const reasons = [];
    const title = job.title ?? '';

    if (rejectEmployment.has(job.employment_type)) reasons.push({ rule: 'employment_type', detail: job.employment_type });
    if (rejectRemote.has(job.remote_model)) reasons.push({ rule: 'remote_model', detail: job.remote_model });
    for (const keyword of excludedInTitle(title)) reasons.push({ rule: 'title_keyword', detail: keyword });
    for (const keyword of excludedInText(`${title} ${job.description ?? ''}`)) reasons.push({ rule: 'text_keyword', detail: keyword });

    if (placeOf(job.location, criteria) === 'foreign') reasons.push({ rule: 'location', detail: foreignPlaces(job.location).join(', ') });

    // Only a stated EUR maximum below the minimum is "clearly too low"; a
    // monthly figure counts twelve times, an hourly one 1,700 times. No figure,
    // no rejection; another currency goes to the model and classify.js.
    const perYear = { year: 1, month: 12, hour: 1700 }[job.salary_period];
    const salaryMax = Number(job.salary_max) * (perYear ?? NaN);
    // A yearly figure below 1,000 is no salary but a typo or thousands: never a reason to reject.
    if (salaryMin !== null && job.salary_max != null && job.salary_currency === 'EUR' && salaryMax >= 1000 && salaryMax < salaryMin) {
      reasons.push({ rule: 'salary', detail: `max ${salaryMax} EUR/Jahr < ${salaryMin}` });
    }

    // "Voll- oder Teilzeit" stays; only part-time without a full-time option goes.
    if (rejectPartTimeOnly && workSchedule(job) === 'part_time') reasons.push({ rule: 'part_time', detail: 'nur Teilzeit' });

    // Fixed office days every week mean hybrid, whatever the source's remote flag says.
    const officeDays = rejectWeeklyOfficeDays ? weeklyOfficeDays(job.description) : null;
    if (officeDays) reasons.push({ rule: 'office_days', detail: officeDays.slice(0, 80) });

    return { outcome: reasons.length > 0 ? 'rules_rejected' : 'rules_passed', reasons };
  };
}
