import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createRules } from '../src/lib/rules.js';

const criteria = JSON.parse(readFileSync(new URL('../config/criteria.example.json', import.meta.url), 'utf8'));
const check = createRules(criteria);
const job = (overrides) => ({
  title: 'AI Automation Engineer (m/w/d)',
  description: 'Du baust Workflows mit n8n.',
  remote_model: 'remote',
  employment_type: 'permanent',
  salary_min: null,
  salary_max: null,
  salary_currency: null,
  salary_period: null,
  ...overrides,
});

test('a matching job passes without reasons', () => {
  assert.deepEqual(check(job()), { outcome: 'rules_passed', reasons: [] });
});

test('unknown never rejects', () => {
  assert.equal(check(job({ remote_model: 'unknown', employment_type: 'unknown' })).outcome, 'rules_passed');
  assert.equal(check({ title: 'LLM Engineer' }).outcome, 'rules_passed');
});

test('clear mismatches are rejected with the reason', () => {
  assert.deepEqual(check(job({ remote_model: 'onsite' })), {
    outcome: 'rules_rejected',
    reasons: [{ rule: 'remote_model', detail: 'onsite' }],
  });
  assert.deepEqual(check(job({ employment_type: 'freelance' })).reasons, [{ rule: 'employment_type', detail: 'freelance' }]);
  assert.equal(check(job({ remote_model: 'hybrid' })).outcome, 'rules_passed');
});

test('excluded title keywords reject, the same word in the description does not', () => {
  assert.deepEqual(check(job({ title: 'KI-Trainer (m/w/d)' })).reasons, [{ rule: 'title_keyword', detail: 'trainer*' }]);
  assert.deepEqual(check(job({ title: 'Pre-Sales Engineer AI' })).reasons, [{ rule: 'title_keyword', detail: 'pre-sales' }]);
  // Addendum 2: only unambiguous title words exclude; a sales operations role that builds internal systems passes.
  assert.equal(check(job({ title: 'Sales Operations Automation Engineer' })).outcome, 'rules_passed');
  assert.equal(check(job({ title: 'Engineering – Internal AI Transformation' })).outcome, 'rules_passed');
  assert.equal(check(job({ description: 'Du arbeitest eng mit Sales und unseren Beratern zusammen.' })).outcome, 'rules_passed');
  // "intern" as a whole word only: "international" and "internal" are fine.
  assert.equal(check(job({ title: 'AI Engineer International Team' })).outcome, 'rules_passed');
});

test('text keywords look at title and description', () => {
  const strict = createRules({ exclude_text_keywords: ['reisebereitschaft'] });
  assert.deepEqual(strict(job({ description: 'Hohe Reisebereitschaft erforderlich.' })).reasons, [
    { rule: 'text_keyword', detail: 'reisebereitschaft' },
  ]);
});

test('salary rejects only a stated EUR maximum below the minimum (monthly x 12)', () => {
  const salary = (overrides) => job({ salary_currency: 'EUR', salary_period: 'year', ...overrides });
  assert.deepEqual(check(salary({ salary_min: 38000, salary_max: 45000 })).reasons, [{ rule: 'salary', detail: 'max 45000 EUR/Jahr < 50000' }]);
  assert.equal(check(salary({ salary_min: 45000, salary_max: 60000 })).outcome, 'rules_passed');
  assert.equal(check(salary({ salary_min: 45000, salary_max: null })).outcome, 'rules_passed');
  assert.equal(check(salary({ salary_max: 4000, salary_period: 'month' })).outcome, 'rules_rejected');
  assert.equal(check(salary({ salary_max: 4500, salary_period: 'month' })).outcome, 'rules_passed');
  assert.equal(check(salary({ salary_max: 30, salary_period: 'hour' })).outcome, 'rules_passed');
  assert.equal(check(salary({ salary_max: 85 })).outcome, 'rules_passed'); // "85" means 85k, not 85 EUR
  assert.equal(check(salary({ salary_max: 45000, salary_currency: 'USD' })).outcome, 'rules_passed');
  // Postgres can hand numbers over as strings.
  assert.equal(check(salary({ salary_max: '45000' })).outcome, 'rules_rejected');
});

test('all matching rules are reported', () => {
  const result = check(job({ title: 'Werkstudent Vertrieb', employment_type: 'working_student', remote_model: 'onsite' }));
  assert.deepEqual(
    result.reasons.map((reason) => reason.rule),
    ['employment_type', 'remote_model', 'title_keyword'],
  );
});

test('a typo in the criteria fails instead of silently disabling a rule', () => {
  assert.throws(() => createRules({ reject_remote_models: ['onsit'] }), /unknown value\(s\) onsit/);
  assert.throws(() => createRules({ reject_employment_types: 'freelance' }), /must be a list/);
  assert.throws(() => createRules({ salary_min_eur_per_year: '50k' }), /must be a number/);
  assert.equal(createRules({})(job()).outcome, 'rules_passed');
  assert.equal(createRules(undefined)(job()).outcome, 'rules_passed');
});

test('location: rejects only postings tied to places elsewhere', () => {
  const outcome = (location) => check(job({ location })).outcome;
  for (const location of ['USA', 'Canada, USA', 'United Kingdom - Remote', 'Hybrid London', 'Paris, Île-de-France, France', 'Zürich', 'LATAM', 'Amsterdam; Eindhoven']) {
    assert.equal(outcome(location), 'rules_rejected', location);
  }
  for (const location of ['Germany', 'München, Bayern, Deutschland', 'Berlin', 'Germany, Ireland, Spain, Sweden, UK', 'EMEA, USA', 'Remote (Europe)', 'Anywhere', 'Remote', 'Nirgends HQ', 'Worms', '', null]) {
    assert.equal(outcome(location), 'rules_passed', String(location));
  }
  assert.deepEqual(check(job({ location: 'Canada, USA' })).reasons, [{ rule: 'location', detail: 'usa, canada' }]);
});
