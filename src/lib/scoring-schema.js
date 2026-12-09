// The fixed answer format of the scoring models, and our own check of it.
//
// The schema goes to the API as structured output (output_config.format), so
// the model can only answer in this shape. We still check every answer
// ourselves: the API does not enforce numeric ranges or lengths, a refused or
// cut-off answer may not match at all, and the posting text that the model
// read is untrusted.

// Used only when config/criteria.json sets no fit_threshold.
export const DEFAULT_FIT_THRESHOLD = 6;

export const REMOTE_SHARES = ['full_remote', 'mostly_remote', 'hybrid', 'onsite', 'unknown'];
export const WORK_FOCUSES = ['building', 'mixed', 'client_facing', 'teaching', 'unknown'];
export const SALARY_ANSWERS = ['yes', 'no', 'unknown'];
export const CONFIDENCES = ['high', 'medium', 'low'];
export const CLIENT_CONTACT = ['none', 'low', 'high', 'unknown'];
export const TRAINING_SHARE = ['none', 'part', 'core', 'unknown'];
export const SCHEDULES = ['full_time', 'full_or_part', 'part_time_only', 'unknown'];
export const CONTRACTS = ['permanent', 'fixed_term', 'freelance', 'internship', 'working_student', 'apprenticeship', 'other', 'unknown'];
// How often the candidate must be in an office, beyond what remote_share says.
export const OFFICE_DUTIES = ['none', 'occasional', 'every_few_weeks', 'monthly_or_more', 'unclear', 'unknown'];
// Where the candidate may live and work from.
export const RESIDENCES = ['germany_possible', 'other_countries_only', 'region_unclear', 'unknown'];
export const STARTS = ['asap', 'date_flexible', 'date_fixed', 'not_stated'];
export const SALARY_PERIODS = ['year', 'month', 'hour', 'unknown'];

const LIMITS = { reason: 300, item: 80, requirements: 5, skills: 10, open: 5, evidence: 200, years: 60, company: 200, sentence: 200 };

// Only keywords the API supports for structured output: no minimum/maximum,
// no length limits, additionalProperties false on every object.
export const EVALUATION_SCHEMA = {
  type: 'object',
  properties: {
    fit: { type: 'integer', description: 'Fit to the candidate profile, 1 (none) to 10 (ideal)' },
    remote_share: { type: 'string', enum: REMOTE_SHARES },
    work_focus: { type: 'string', enum: WORK_FOCUSES },
    salary_at_least_50k_eur: { type: 'string', enum: SALARY_ANSWERS },
    key_requirements: { type: 'array', items: { type: 'string' } },
    skill_tags: { type: 'array', items: { type: 'string' } },
    reason: { type: 'string', description: 'One concrete sentence in German' },
    confidence: { type: 'string', enum: CONFIDENCES },
    injection_suspected: { type: 'boolean' },
    remote_evidence: { type: 'string', description: 'The words of the posting that decide remote_share, or empty' },
    client_contact: { type: 'string', enum: CLIENT_CONTACT },
    training_share: { type: 'string', enum: TRAINING_SHARE },
    years_experience: { type: 'string', description: 'Years of experience the posting asks for, in German, or empty' },
    salary_min: { type: 'integer', description: 'Lowest stated salary figure as written, 0 when not stated' },
    salary_max: { type: 'integer', description: 'Highest stated salary figure as written, 0 when not stated' },
    salary_currency: { type: 'string', description: 'ISO code of the stated salary, e.g. EUR or USD, or empty' },
    salary_period: { type: 'string', enum: SALARY_PERIODS },
    weekly_hours: { type: 'integer', description: 'Weekly hours the stated salary is for, 0 when not stated' },
    office_duty: { type: 'string', enum: OFFICE_DUTIES },
    residence: { type: 'string', enum: RESIDENCES },
    start: { type: 'string', enum: STARTS },
    start_month: { type: 'string', description: 'Stated start as YYYY-MM, or empty' },
    application_deadline: { type: 'string', description: 'Last day to apply, day first: DD.MM.YYYY, or DD.MM. when no year is given; empty when none' },
    schedule: { type: 'string', enum: SCHEDULES },
    contract: { type: 'string', enum: CONTRACTS },
    open_points: { type: 'array', items: { type: 'string' } },
    company_summary: { type: 'string', description: 'What the hiring company does, one short German sentence, or empty' },
    proof: { type: 'string', description: 'German sentence: which project of the candidate shows the most important requirement, or empty' },
    gap: { type: 'string', description: 'German sentence: the main gap that remains, or empty' },
  },
  required: [
    'fit',
    'remote_share',
    'work_focus',
    'salary_at_least_50k_eur',
    'key_requirements',
    'skill_tags',
    'reason',
    'confidence',
    'injection_suspected',
    'remote_evidence',
    'client_contact',
    'training_share',
    'years_experience',
    'salary_min',
    'salary_max',
    'salary_currency',
    'salary_period',
    'weekly_hours',
    'office_duty',
    'residence',
    'start',
    'start_month',
    'application_deadline',
    'schedule',
    'contract',
    'open_points',
    'company_summary',
    'proof',
    'gap',
  ],
  additionalProperties: false,
};

function shorten(text, max) {
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The model writes the deadline day first, as German postings do ("15.01.2027",
 * "31.03."): a month-day form made Haiku swap day and month in a test. Returns
 * the stored form, YYYY-MM-DD or MM-DD without a year, or '' when the text is
 * no real calendar day (29 February allowed without a year).
 */
export function normalizeDeadline(value) {
  const text = String(value ?? '').trim();
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})?$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!german && !iso) return '';
  const [day, month, year] = german ? [german[1], german[2], german[3]] : [iso[3], iso[2], iso[1]];
  const date = new Date(Date.UTC(year ? Number(year) : 2028, Number(month) - 1, Number(day)));
  if (date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return '';
  const monthDay = `${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return year ? `${year}-${monthDay}` : monthDay;
}

function cleanList(list, maxItems) {
  return [...new Set(list.map((item) => shorten(item, LIMITS.item)).filter(Boolean))].slice(0, maxItems);
}

/**
 * Checks a parsed answer against the schema and the ranges the API cannot
 * enforce. Over-long text is shortened rather than rejected: that is not a
 * reason to pay for a second model.
 *
 * @returns { evaluation, problems } - evaluation is null when problems is not empty
 */
export function validateEvaluation(value) {
  const problems = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { evaluation: null, problems: ['not_an_object'] };

  const allowed = new Set(EVALUATION_SCHEMA.required);
  for (const key of Object.keys(value)) if (!allowed.has(key)) problems.push(`unexpected_field:${key}`);
  for (const key of EVALUATION_SCHEMA.required) if (!(key in value)) problems.push(`missing_field:${key}`);
  if (problems.length > 0) return { evaluation: null, problems };

  if (!Number.isInteger(value.fit) || value.fit < 1 || value.fit > 10) problems.push('fit_out_of_range');
  const enums = [
    ['remote_share', REMOTE_SHARES],
    ['work_focus', WORK_FOCUSES],
    ['salary_at_least_50k_eur', SALARY_ANSWERS],
    ['confidence', CONFIDENCES],
    ['client_contact', CLIENT_CONTACT],
    ['training_share', TRAINING_SHARE],
    ['schedule', SCHEDULES],
    ['contract', CONTRACTS],
    ['salary_period', SALARY_PERIODS],
    ['office_duty', OFFICE_DUTIES],
    ['residence', RESIDENCES],
    ['start', STARTS],
  ];
  for (const [key, options] of enums) if (!options.includes(value[key])) problems.push(`invalid_value:${key}`);
  for (const key of ['key_requirements', 'skill_tags', 'open_points']) {
    if (!Array.isArray(value[key]) || value[key].some((item) => typeof item !== 'string')) problems.push(`invalid_value:${key}`);
  }
  if (typeof value.reason !== 'string' || value.reason.trim() === '') problems.push('invalid_value:reason');
  if (typeof value.injection_suspected !== 'boolean') problems.push('invalid_value:injection_suspected');
  for (const key of ['remote_evidence', 'years_experience', 'company_summary', 'salary_currency', 'start_month', 'application_deadline', 'proof', 'gap']) {
    if (typeof value[key] !== 'string') problems.push(`invalid_value:${key}`);
  }
  for (const key of ['salary_min', 'salary_max', 'weekly_hours']) {
    if (!Number.isInteger(value[key]) || value[key] < 0) problems.push(`invalid_value:${key}`);
  }
  // A malformed month is not worth a second model: it counts as not stated.
  const startMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value.start_month ?? '').trim()) ? value.start_month.trim() : '';
  if (problems.length > 0) return { evaluation: null, problems };

  return {
    evaluation: {
      fit: value.fit,
      remote_share: value.remote_share,
      work_focus: value.work_focus,
      salary_at_least_50k_eur: value.salary_at_least_50k_eur,
      key_requirements: cleanList(value.key_requirements, LIMITS.requirements),
      skill_tags: cleanList(value.skill_tags, LIMITS.skills),
      reason: shorten(value.reason, LIMITS.reason),
      confidence: value.confidence,
      injection_suspected: value.injection_suspected,
      remote_evidence: shorten(value.remote_evidence, LIMITS.evidence),
      client_contact: value.client_contact,
      training_share: value.training_share,
      years_experience: shorten(value.years_experience, LIMITS.years),
      salary_min: value.salary_min,
      salary_max: value.salary_max,
      salary_currency: value.salary_currency.trim().toUpperCase().slice(0, 3),
      salary_period: value.salary_period,
      weekly_hours: value.weekly_hours,
      office_duty: value.office_duty,
      residence: value.residence,
      start: value.start,
      start_month: startMonth,
      // Like the start month: a malformed date counts as not stated.
      application_deadline: normalizeDeadline(value.application_deadline),
      schedule: value.schedule,
      contract: value.contract,
      open_points: cleanList(value.open_points, LIMITS.open),
      company_summary: shorten(value.company_summary, LIMITS.company),
      proof: shorten(value.proof, LIMITS.sentence),
      gap: shorten(value.gap, LIMITS.sentence),
    },
    problems,
  };
}

/**
 * Fields that cannot all be true at once for this candidate. A high fit
 * together with a clear "no" on a must-have means the answer is unreliable.
 */
export function findContradictions(evaluation, criteria) {
  const threshold = criteria?.fit_threshold ?? DEFAULT_FIT_THRESHOLD;
  if (evaluation.fit < threshold) return [];
  // Salary, place and office days are no contradiction: the model leaves them
  // out of the fit on purpose and classify.js applies them (addendum 2).
  const contradictions = [];
  if (evaluation.work_focus === 'client_facing' || evaluation.work_focus === 'teaching') {
    contradictions.push(`high_fit_but_${evaluation.work_focus}`);
  }
  return contradictions;
}
