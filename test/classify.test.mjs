import assert from 'node:assert/strict';
import test from 'node:test';
import { eurPerYear } from '../src/lib/classify.js';
import { parseEcbRates } from '../src/lib/fx.js';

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
