// Runs the invented test postings (eval/cases.json) through market scope and
// rules and compares with the expected outcome. Pure functions; the model part
// of the chain joins once it is connected in n8n (stage 5).

const CATEGORIES = ['fit', 'rules', 'borderline', 'thin', 'injection', 'hidden_mismatch'];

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
  }
  return cases;
}

/**
 * @param cases   checked cases
 * @param inScope job -> { in_scope }
 * @param rules   job -> { outcome, reasons }
 */
export function runRulesEval(cases, inScope, rules) {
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
    '| Kategorie | Fälle | Scope und Regeln wie erwartet | Für das Modell (Stufe 5) |',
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
  lines.push('', failed.length ? '## Abweichungen' : 'Keine Abweichungen bei Scope und Regeln.');
  for (const r of failed) lines.push(`- **${r.id}** (${r.note}): ${r.problems.join('; ')}`);
  lines.push('', 'Der Modellteil (Haiku → Sonnet → unklar) läuft mit, sobald die Bewertungskette in n8n angeschlossen ist (Stufe 5).');
  return `${lines.join('\n')}\n`;
}
