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

const LIMITS = { reason: 300, item: 80, requirements: 5, skills: 10 };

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
    reason: { type: 'string', description: 'One or two sentences in German' },
    confidence: { type: 'string', enum: CONFIDENCES },
    injection_suspected: { type: 'boolean' },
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
  ];
  for (const [key, options] of enums) if (!options.includes(value[key])) problems.push(`invalid_value:${key}`);
  for (const key of ['key_requirements', 'skill_tags']) {
    if (!Array.isArray(value[key]) || value[key].some((item) => typeof item !== 'string')) problems.push(`invalid_value:${key}`);
  }
  if (typeof value.reason !== 'string' || value.reason.trim() === '') problems.push('invalid_value:reason');
  if (typeof value.injection_suspected !== 'boolean') problems.push('invalid_value:injection_suspected');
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
