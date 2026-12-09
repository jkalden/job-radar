import assert from 'node:assert/strict';
import test from 'node:test';
import { eurPerYear, parseEcbRates } from '../src/lib/fx.js';

// The result classes themselves are checked case by case in eval/cases.json (test/eval-cases.test.mjs).

test('salaries become EUR per year for full-time work', () => {
  assert.equal(eurPerYear(4000, { currency: 'EUR', period: 'month' }), 48000);
  assert.equal(eurPerYear(30, { currency: 'EUR', period: 'hour' }), 51000);
  assert.equal(eurPerYear(2400, { currency: 'USD', period: 'month', rates: { USD: 1.2 } }), 24000);
  assert.equal(eurPerYear(30000, { currency: 'EUR', period: 'year', weeklyHours: 20 }), 60000);
  assert.equal(eurPerYear(30, { currency: 'EUR', period: 'hour', weeklyHours: 20 }), 51000, 'an hourly rate is already full-time');
});

test('what cannot be converted never becomes a figure', () => {
  assert.equal(eurPerYear(2400, { currency: 'USD', period: 'month' }), null, 'no rate');
  assert.equal(eurPerYear(60000, { currency: 'EUR', period: 'unknown' }), null);
  assert.equal(eurPerYear(0, { currency: 'EUR', period: 'year' }), null);
  assert.equal(eurPerYear(85, { currency: 'EUR', period: 'year' }), null, '85 means 85k, not a salary');
});

test('ECB rates are read from the daily XML', () => {
  const xml = `<Cube><Cube time='2026-12-08'><Cube currency='USD' rate='1.0812'/><Cube currency='CHF' rate='0.9401'/></Cube></Cube>`;
  assert.deepEqual(parseEcbRates(xml), { USD: 1.0812, CHF: 0.9401 });
  assert.deepEqual(parseEcbRates(''), {});
  assert.deepEqual(parseEcbRates(undefined), {});
});

test('application deadline: past excludes, within a week is the first hint, later says nothing (addendum 4)', async () => {
  const { classify } = await import('../src/lib/classify.js');
  const { DEFAULT_ANSWER } = await import('../scripts/lib/eval-cases.mjs');
  const job = { title: 'AI Engineer', location: 'Deutschland', remote_model: 'remote', employment_type: 'permanent', posted_at: '2027-01-02T08:00:00Z' };
  const run = (deadline, extra = {}) => classify({ ...DEFAULT_ANSWER, ...extra, application_deadline: deadline }, job, { fit_threshold: 6, salary_min_eur_per_year: 50000, earliest_start: '2027-04-01' }, {}, { today: '2027-01-15' });

  assert.deepEqual(run('2027-01-14').exclusions, ['Bewerbungsfrist abgelaufen (14.01.)']);
  assert.equal(run('2027-01-14').result, 'ausschluss');
  assert.deepEqual(run('2027-01-15').exclusions, [], 'the last day itself still counts');
  assert.equal(run('2027-01-22').notes[0], 'Bewerbungsfrist 22.01.', 'seven days ahead is a hint');
  assert.equal(run('2027-01-22', { start: 'asap' }).notes[0], 'Bewerbungsfrist 22.01.', 'before every other hint');
  assert.deepEqual(run('2027-01-23').notes, [], 'eight days ahead: only the job list shows it');
  assert.equal(run('2027-01-23').application_deadline, '2027-01-23');
  assert.equal(run('').application_deadline, null);
  assert.deepEqual(run('').notes, []);
});

test('a deadline without a year is its next occurrence from the publication day', async () => {
  const { resolveDeadline } = await import('../src/lib/classify.js');
  assert.equal(resolveDeadline('01-20', '2027-01-02'), '2027-01-20');
  assert.equal(resolveDeadline('01-02', '2027-01-02'), '2027-01-02', 'the publication day itself');
  assert.equal(resolveDeadline('12-31', '2027-01-02'), '2027-12-31');
  assert.equal(resolveDeadline('01-01', '2026-12-20'), '2027-01-01', 'over the turn of the year');
  assert.equal(resolveDeadline('02-29', '2027-03-01'), '2028-02-29');
  assert.equal(resolveDeadline('2027-02-10', '2027-03-01'), '2027-02-10', 'a full date is kept as it is');
  assert.equal(resolveDeadline('', '2027-01-02'), null);
  assert.equal(resolveDeadline('soon', '2027-01-02'), null);
});

test('only real calendar days pass as a deadline; the Berlin day is used for "today"', async () => {
  const { normalizeDeadline } = await import('../src/lib/scoring-schema.js');
  const { berlinDay } = await import('../src/lib/classify.js');
  const cases = { '18.01.2027': '2027-01-18', '10.01.2027': '2027-01-10', '1.2.2027': '2027-02-01', '20.01.': '01-20', '29.02.': '02-29', ' 31.03. ': '03-31', '2027-01-20': '2027-01-20' };
  for (const [text, stored] of Object.entries(cases)) assert.equal(normalizeDeadline(text), stored, text);
  // Month-day without a year is ambiguous ("10-01"), so it never passes from the model.
  for (const bad of ['29.02.2027', '32.01.', '01-20', '10-01', '2027-1-20', '', 'laufend', null]) assert.equal(normalizeDeadline(bad), '', String(bad));
  assert.equal(berlinDay('2027-01-14T23:30:00Z'), '2027-01-15', 'half past midnight in Berlin');
  assert.equal(berlinDay(null), null);
  assert.equal(berlinDay('nonsense'), null);
});
