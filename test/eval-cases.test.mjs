import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { classify } from '../src/lib/classify.js';
import { createRules } from '../src/lib/rules.js';
import { createScopeFilter } from '../src/lib/scope.js';
import { checkCases, EVAL_TODAY, formatEval, runRulesEval, TEST_RATES } from '../scripts/lib/eval-cases.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

test('the invented eval cases match scope and rules (regression guard)', () => {
  const cases = checkCases(read('../eval/cases.json'));
  const criteria = read('../config/criteria.example.json');
  const results = runRulesEval(cases, createScopeFilter(read('../config/scope.json')), createRules(criteria), (answer, job) => classify(answer, job, criteria, TEST_RATES, { today: EVAL_TODAY }));
  const failed = results.filter((r) => !r.ok).map((r) => `${r.id}: ${r.problems.join('; ')}`);
  assert.deepEqual(failed, []);
});

test('a deviating case is reported, not hidden', () => {
  const cases = checkCases({ cases: [{ id: 'x', category: 'rules', note: 'n', job: { title: 'AI Engineer', remote_model: 'remote' }, expect: { scope: true, rules: 'rejected', rule: 'remote_model' } }] });
  const results = runRulesEval(cases, () => ({ in_scope: true }), () => ({ outcome: 'rules_passed', reasons: [] }));
  assert.equal(results[0].ok, false);
  assert.match(formatEval(results, cases, { criteriaFile: 'c' }), /\*\*x\*\* \(n\): Regeln: rules_passed, erwartet: rules_rejected durch remote_model/);
});

test('malformed cases are refused', () => {
  assert.throws(() => checkCases({ cases: [] }), /non-empty/);
  assert.throws(() => checkCases({ cases: [{ id: 'a', category: 'nope', job: { title: 't' }, expect: { scope: true } }] }), /category/);
  assert.throws(() => checkCases({ cases: [{ id: 'a', category: 'fit', job: { title: 't' }, expect: { scope: true, rules: 'passed' } }] }), /model.fit/);
});
