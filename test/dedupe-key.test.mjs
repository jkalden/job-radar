import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dedupeKey, normalizeCompany, normalizeTitle } from '../src/lib/dedupe-key.js';

test('company: legal forms, case, umlauts and punctuation do not matter', () => {
  const variants = ['Müller Automation GmbH', 'MUELLER AUTOMATION', 'Müller Automation GmbH & Co. KG', 'Müller-Automation UG (haftungsbeschränkt)'];
  for (const variant of variants) assert.equal(normalizeCompany(variant), 'mueller automation');
  assert.equal(normalizeCompany('Verein für Technik e.V.'), 'verein fuer technik');
  assert.equal(normalizeCompany('Example Robotics, Inc.'), 'example robotics');
});

test('company: a name that is only a legal form is kept', () => {
  assert.equal(normalizeCompany('AG'), 'ag');
  assert.equal(normalizeCompany('SE GmbH'), 'se');
});

test('title: gender markers in all common spellings are removed', () => {
  const variants = [
    'AI Automation Engineer (m/w/d)',
    'AI Automation Engineer (w/m/d)',
    'AI Automation Engineer (f/m/x)',
    'AI Automation Engineer m/w/d',
    'AI Automation Engineer (all genders)',
    'AI Automation Engineer (gn)',
    'AI  Automation   Engineer',
  ];
  for (const variant of variants) assert.equal(normalizeTitle(variant), 'ai automation engineer');
  for (const variant of ['Entwickler:in', 'Entwickler*in', 'Entwickler/in', 'Entwickler/-in', 'Entwickler (m/w/d)']) {
    assert.equal(normalizeTitle(variant), 'entwickler');
  }
});

test('title: different roles stay different', () => {
  assert.notEqual(normalizeTitle('C++ Entwickler'), normalizeTitle('C# Entwickler'));
  assert.notEqual(normalizeTitle('Senior AI Engineer'), normalizeTitle('AI Engineer'));
  // "w/d" style letters inside words are not gender markers.
  assert.equal(normalizeTitle('Frontend/Backend Developer'), 'frontend backend developer');
});

test('dedupeKey joins both parts and refuses empty input', () => {
  assert.equal(dedupeKey('Musterwerk Automation GmbH', 'AI Automation Engineer (m/w/d)'), 'musterwerk automation|ai automation engineer');
  assert.equal(
    dedupeKey('Musterwerk Automation GmbH & Co. KG', 'AI Automation Engineer (w/m/d)'),
    dedupeKey('musterwerk automation', 'ai automation engineer'),
  );
  assert.equal(dedupeKey('', 'AI Engineer'), null);
  assert.equal(dedupeKey('Musterwerk', '(m/w/d)'), null);
  assert.equal(dedupeKey(null, undefined), null);
});
