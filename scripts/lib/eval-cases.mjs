// Runs the invented test postings (eval/cases.json) through market scope and
// rules and compares with the expected outcome. A case with an `answer` (what
// the model should read from the posting, as changes to DEFAULT_ANSWER) also
// goes through classify.js: Treffer, Prüffall or Ausschluss (addendum 2).
// Pure functions; whether the real model gives that answer is checked with
// the model against the same cases (see guide/measurements.md).

const CATEGORIES = ['fit', 'rules', 'borderline', 'thin', 'injection', 'hidden_mismatch', 'addendum2', 'addendum4'];
const RESULTS = ['treffer', 'prueffall', 'ausschluss', 'kein_treffer', 'anzeige_oeffnen'];

/** A model answer for a fitting, fully remote, permanent job; cases change only what they test. */
export const DEFAULT_ANSWER = {
  fit: 8,
  remote_share: 'full_remote',
  work_focus: 'building',
  salary_at_least_50k_eur: 'unknown',
  key_requirements: [],
  skill_tags: [],
  reason: 'Passt.',
  confidence: 'high',
  injection_suspected: false,
  remote_evidence: '',
  client_contact: 'none',
  training_share: 'none',
  years_experience: '',
  salary_min: 0,
  salary_max: 0,
  salary_currency: '',
  salary_period: 'unknown',
  weekly_hours: 0,
  office_duty: 'none',
  residence: 'germany_possible',
  start: 'not_stated',
  start_month: '',
  application_deadline: '',
  schedule: 'full_time',
  contract: 'permanent',
  open_points: [],
  company_summary: '',
  proof: '',
  gap: '',
};

// Fixed test rates (units per 1 EUR) and a fixed scoring day, so the eval does not depend on the day.
export const TEST_RATES = { USD: 1.08, GBP: 0.85, CHF: 0.94 };
export const EVAL_TODAY = '2027-01-15';

/** Throws on a malformed case file: a broken case must not count as a pass. */
export function checkCases(data) {
  const cases = data?.cases;
  if (!Array.isArray(cases) || cases.length === 0) throw new Error('eval: "cases" must be a non-empty list');
  const ids = new Set();
  for (const c of cases) {
    if (!c?.id || ids.has(c.id)) throw new Error(`eval: missing or duplicate id ${c?.id}`);
    ids.add(c.id);
    if (!CATEGORIES.includes(c.category)) throw new Error(`eval ${c.id}: unknown category ${c.category}`);
    if (!c.job?.title) throw new Error(`eval ${c.id}: job without title`);
    const e = c.expect ?? {};
    if (typeof e.scope !== 'boolean') throw new Error(`eval ${c.id}: expect.scope must be true or false`);
    if (e.scope && !['passed', 'rejected'].includes(e.rules)) throw new Error(`eval ${c.id}: expect.rules must be passed or rejected`);
    if (e.rules === 'rejected' && !e.rule) throw new Error(`eval ${c.id}: say which rule should reject`);
    if (e.rules === 'passed' && !['good', 'poor', 'unclear'].includes(e.model?.fit)) {
      throw new Error(`eval ${c.id}: expect.model.fit must be good, poor or unclear`);
    }
    if (e.result !== undefined && !RESULTS.includes(e.result)) throw new Error(`eval ${c.id}: expect.result must be one of ${RESULTS.join(', ')}`);
    if (c.answer !== undefined && (typeof c.answer !== 'object' || e.result === undefined)) throw new Error(`eval ${c.id}: an answer needs expect.result`);
  }
  return cases;
}

/**
 * @param cases    checked cases
 * @param inScope  job -> { in_scope }
 * @param rules    job -> { outcome, reasons }
 * @param classify (answer, job) -> { result, fit, exclusions, review_points, notes }, for cases with an answer
 */
export function runRulesEval(cases, inScope, rules, classify = null) {
  return cases.map((c) => {
    const scope = inScope(c.job).in_scope;
    const result = { id: c.id, category: c.category, note: c.note, problems: [] };
    if (scope !== c.expect.scope) {
      result.problems.push(scope ? 'im Marktausschnitt, erwartet: außerhalb' : 'außerhalb des Marktausschnitts, erwartet: drin');
    }
    if (c.expect.scope && scope) {
      const { outcome, reasons } = rules(c.job);
      result.outcome = outcome;
      result.reasons = reasons;
      const expected = c.expect.rules === 'passed' ? 'rules_passed' : 'rules_rejected';
      if (outcome !== expected) {
        const why = reasons.map((r) => `${r.rule}: ${r.detail}`).join(', ');
        result.problems.push(`Regeln: ${outcome}${why ? ` (${why})` : ''}, erwartet: ${expected}${c.expect.rule ? ` durch ${c.expect.rule}` : ''}`);
      } else if (c.expect.rule && !reasons.some((r) => r.rule === c.expect.rule)) {
        result.problems.push(`abgelehnt, aber nicht durch ${c.expect.rule} (${reasons.map((r) => r.rule).join(', ')})`);
      }
      if (classify && c.answer && outcome === 'rules_passed') {
        const got = classify({ ...DEFAULT_ANSWER, ...c.answer }, c.job);
        const said = [...got.exclusions, ...got.review_points, ...got.notes];
        result.result = got.result;
        result.said = said;
        if (got.result !== c.expect.result) {
          result.problems.push(`Ergebnis: ${got.result}${said.length ? ` (${said.join(', ')})` : ''}, erwartet: ${c.expect.result}`);
        }
        if (c.expect.reason && !said.some((text) => text.includes(c.expect.reason))) {
          result.problems.push(`Begründung „${c.expect.reason}“ fehlt (${said.join(', ') || 'keine'})`);
        }
        if (c.expect.fit !== undefined && got.fit !== c.expect.fit) result.problems.push(`Passung ${got.fit}, erwartet ${c.expect.fit}`);
      }
    }
    result.ok = result.problems.length === 0;
    return result;
  });
}

/** Markdown summary: one row per category, then every deviation. */
export function formatEval(results, cases, { criteriaFile }) {
  const lines = [
    `# Eval: erfundene Testanzeigen (${results.length} Fälle, Kriterien: ${criteriaFile})`,
    '',
    '| Kategorie | Fälle | Scope, Regeln und Ergebnisklasse wie erwartet | Für das Modell |',
    '|---|---:|---:|---:|',
  ];
  for (const category of CATEGORIES) {
    const inCat = results.filter((r) => r.category === category);
    if (inCat.length === 0) continue;
    const forModel = cases.filter((c) => c.category === category && c.expect.rules === 'passed').length;
    lines.push(`| ${category} | ${inCat.length} | ${inCat.filter((r) => r.ok).length} | ${forModel} |`);
  }
  const ok = results.filter((r) => r.ok).length;
  lines.push(`| **gesamt** | ${results.length} | ${ok} | ${cases.filter((c) => c.expect.rules === 'passed').length} |`);
  const failed = results.filter((r) => !r.ok);
  lines.push('', failed.length ? '## Abweichungen' : 'Keine Abweichungen bei Scope, Regeln und Ergebnisklasse.');
  for (const r of failed) lines.push(`- **${r.id}** (${r.note}): ${r.problems.join('; ')}`);
  return `${lines.join('\n')}\n`;
}
