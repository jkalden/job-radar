// The fixed answer format of the scoring models, and our own check of it.
//
// The schema goes to the API as structured output (output_config.format), so
// the model can only answer in this shape. We still check every answer
// ourselves: the API does not enforce numeric ranges or lengths, a refused or
// cut-off answer may not match at all, and the posting text that the model
// read is untrusted.

export const REMOTE_SHARES = ['full_remote', 'mostly_remote', 'hybrid', 'onsite', 'unknown'];
export const WORK_FOCUSES = ['building', 'mixed', 'client_facing', 'teaching', 'unknown'];
export const SALARY_ANSWERS = ['yes', 'no', 'unknown'];
export const CONFIDENCES = ['high', 'medium', 'low'];
export const CLIENT_CONTACT = ['none', 'low', 'high', 'unknown'];
export const TRAINING_SHARE = ['none', 'part', 'core', 'unknown'];
export const SCHEDULES = ['full_time', 'full_or_part', 'part_time_only', 'unknown'];
export const CONTRACTS = ['permanent', 'fixed_term', 'freelance', 'other', 'unknown'];

const LIMITS = { reason: 300, item: 80, requirements: 5, skills: 10, open: 5, evidence: 200, years: 60, company: 200 };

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
    salary_max_eur_per_year: { type: 'integer', description: 'Stated maximum in EUR per year, 0 when not stated' },
    schedule: { type: 'string', enum: SCHEDULES },
    contract: { type: 'string', enum: CONTRACTS },
    open_points: { type: 'array', items: { type: 'string' } },
    company_summary: { type: 'string', description: 'What the hiring company does, one short German sentence, or empty' },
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
    'salary_max_eur_per_year',
    'schedule',
    'contract',
    'open_points',
    'company_summary',
  ],
  additionalProperties: false,
};

function shorten(text, max) {
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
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
  ];
  for (const [key, options] of enums) if (!options.includes(value[key])) problems.push(`invalid_value:${key}`);
  for (const key of ['key_requirements', 'skill_tags', 'open_points']) {
    if (!Array.isArray(value[key]) || value[key].some((item) => typeof item !== 'string')) problems.push(`invalid_value:${key}`);
  }
  if (typeof value.reason !== 'string' || value.reason.trim() === '') problems.push('invalid_value:reason');
  if (typeof value.injection_suspected !== 'boolean') problems.push('invalid_value:injection_suspected');
  for (const key of ['remote_evidence', 'years_experience', 'company_summary']) if (typeof value[key] !== 'string') problems.push(`invalid_value:${key}`);
  if (!Number.isInteger(value.salary_max_eur_per_year) || value.salary_max_eur_per_year < 0) problems.push('invalid_value:salary_max_eur_per_year');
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
      salary_max_eur_per_year: value.salary_max_eur_per_year,
      schedule: value.schedule,
      contract: value.contract,
      open_points: cleanList(value.open_points, LIMITS.open),
      company_summary: shorten(value.company_summary, LIMITS.company),
    },
    problems,
  };
}

/**
 * Fields that cannot all be true at once for this candidate. A high fit
 * together with a clear "no" on a must-have means the answer is unreliable.
 */
export function findContradictions(evaluation, criteria) {
  const threshold = criteria?.fit_threshold ?? 7;
  if (evaluation.fit < threshold) return [];
  const contradictions = [];
  if (evaluation.salary_at_least_50k_eur === 'no') contradictions.push('high_fit_but_salary_too_low');
  if (evaluation.remote_share === 'onsite' && (criteria?.reject_remote_models ?? []).includes('onsite')) {
    contradictions.push('high_fit_but_onsite');
  }
  if (evaluation.work_focus === 'client_facing' || evaluation.work_focus === 'teaching') {
    contradictions.push(`high_fit_but_${evaluation.work_focus}`);
  }
  return contradictions;
}

/**
 * Hard criteria the answer clearly contradicts. These exclude a job from the
 * digest whatever the fit says; anything unknown never excludes.
 * Codes are shown to the reader in German by the digest.
 */
export function hardExclusions(evaluation, criteria) {
  const out = [];
  if (!evaluation) return out;
  const min = criteria?.salary_min_eur_per_year ?? null;
  if (evaluation.remote_share === 'onsite') out.push('vor Ort');
  if (evaluation.remote_share === 'hybrid' && criteria?.reject_weekly_office_days === true) out.push('hybrid');
  if (evaluation.schedule === 'part_time_only' && criteria?.reject_part_time_only === true) out.push('nur Teilzeit');
  if (evaluation.contract === 'fixed_term' || evaluation.contract === 'freelance') out.push(evaluation.contract === 'fixed_term' ? 'befristet' : 'freiberuflich');
  if (min !== null && evaluation.salary_max_eur_per_year > 0 && evaluation.salary_max_eur_per_year < min) out.push('Gehalt unter Mindestwert');
  if (evaluation.training_share === 'core') out.push('Schulung als Kern');
  if (evaluation.client_contact === 'high') out.push('viel Kundenkontakt');
  return out;
}
