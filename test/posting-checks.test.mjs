import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from '../src/lib/classify.js';
import { looksSwapped, partialHomeOffice, requiredForeignLanguages } from '../src/lib/posting-checks.js';
import { DEFAULT_ANSWER } from '../scripts/lib/eval-cases.mjs';

test('partial home office: days, arrangement, "möglich" and hybrid count; full remote wins', () => {
  for (const text of [
    'Mobiles Arbeiten: Je nach Bereich können Sie einzelne Tage ganz bequem von zu Hause arbeiten.',
    'Tageweises Homeoffice ist bei uns selbstverständlich.',
    'Homeoffice nach Absprache mit dem Team.',
    'Angaben bei StepStone: Vollzeit, Homeoffice möglich',
    'Wir arbeiten an einzelnen Tagen remote.',
    '3 Tage vor Ort im Büro in Musterstadt, der Rest mobil.',
    'Hybrid work model with our office in Musterstadt.',
    'We expect you two days per week in the office.',
  ]) assert.equal(partialHomeOffice(text), true, text);
  for (const text of [
    'Homeoffice möglich, auch 100 % remote.',
    'Fully remote within Germany. Hybrid work is possible if you like.',
    'Du arbeitest komplett remote, Homeoffice nach Absprache auch im Ausland.',
    'Wir bauen Automatisierungen mit n8n.',
    'Viele Home-Office Möglichkeiten und Obstkorb.',
    'You can choose between working remotely or in a hybrid model.',
    '',
  ]) assert.equal(partialHomeOffice(text), false, text);
});

test('required foreign languages: required or fluent counts, "a plus" does not', () => {
  assert.deepEqual(requiredForeignLanguages('Du sprichst fließend Französisch und Englisch.'), ['Französisch']);
  assert.deepEqual(requiredForeignLanguages('Fluent French is required for this role.'), ['Französisch']);
  assert.deepEqual(requiredForeignLanguages('Requirements: excellent Dutch and English.'), ['Niederländisch']);
  assert.deepEqual(requiredForeignLanguages('Französischkenntnisse sind von Vorteil.'), []);
  assert.deepEqual(requiredForeignLanguages('Spanish is a plus.'), []);
  assert.deepEqual(requiredForeignLanguages('Sehr gute Deutsch- und Englischkenntnisse.'), []);
  assert.deepEqual(requiredForeignLanguages('Our French office is in Paris.'), []);
  assert.deepEqual(requiredForeignLanguages('Language: native-level German | French | Italian, fluent English.'), []);
  assert.deepEqual(requiredForeignLanguages('Fließend Deutsch und Französisch sind Voraussetzung.'), ['Französisch']);
});

test('swapped company and title: a postcode as company or a legal form as title', () => {
  assert.equal(looksSwapped({ company: '12345 Musterstadt', title: 'Beispiel AI GmbH' }), true);
  assert.equal(looksSwapped({ company: 'Musterwerk', title: 'Fantasia Data AG' }), true);
  assert.equal(looksSwapped({ company: 'Musterwerk GmbH', title: 'AI Engineer (m/w/d)' }), false);
  assert.equal(looksSwapped({ company: '42Werk GmbH', title: 'Agent Engineer' }), false);
});

const answer = (fields = {}) => ({ ...DEFAULT_ANSWER, fit: 7, remote_share: 'unknown', office_duty: 'unknown', residence: 'germany_possible', contract: 'permanent', ...fields });
const criteria = { fit_threshold: 6, reject_weekly_office_days: true };

test('classify: partial home office and a required language exclude; a swapped posting is a Prüffall', () => {
  const partial = classify(answer({ office_duty: 'unclear' }), { title: 'KI-Entwickler', location: 'Musterstadt', description: 'Angaben bei StepStone: Vollzeit, Homeoffice möglich' }, criteria, {}, { today: '2026-12-15' });
  assert.equal(partial.result, 'ausschluss');
  assert.deepEqual(partial.exclusions, ['Homeoffice nur teilweise']);
  assert.ok(!partial.review_points.includes('Homeoffice-Umfang klären'));

  const remote = classify(answer({ remote_share: 'full_remote' }), { title: 'KI-Entwickler', location: 'Remote', description: 'Homeoffice möglich, auch 100 % remote.' }, criteria, {}, { today: '2026-12-15' });
  assert.equal(remote.result, 'treffer');

  const silent = classify(answer(), { title: 'KI-Entwickler', location: 'Musterstadt', description: 'Wir bauen Agenten.' }, criteria, {}, { today: '2026-12-15' });
  assert.equal(silent.result, 'prueffall', 'a text silent on home office stays a question, never an exclusion');

  const french = classify(answer({ remote_share: 'full_remote' }), { title: 'AI Product Engineer', location: 'Europe', description: 'You speak fluent French.' }, criteria, {}, { today: '2026-12-15' });
  assert.deepEqual(french.exclusions, ['Pflichtsprache Französisch']);

  const swapped = classify(answer({ remote_share: 'full_remote' }), { company: '12345 Musterstadt', title: 'Beispiel AI GmbH', location: 'Remote', description: '' }, criteria, {}, { today: '2026-12-15' });
  assert.equal(swapped.result, 'prueffall');
  assert.ok(swapped.review_points.includes('Firma und Titel prüfen (vertauscht?)'));
});

test('title only: a promising title is "Anzeige öffnen", never "kein Treffer"', () => {
  const thin = (title, fields = {}) => classify(answer({ fit: 3, confidence: 'low', remote_share: 'unknown', ...fields }),
    { title, company: 'Beispiel GmbH', location: 'Deutschland', remote_model: 'remote', description: '' }, criteria, {}, { today: '2026-12-15' });
  for (const title of ['AI Capability Engineer', 'RevOps (Data & AI Ops)', 'KI-Implementierer (m/w/d)', 'Automation Specialist', 'Prozessmanager Workflow']) {
    const got = thin(title);
    assert.equal(got.result, 'anzeige_oeffnen', title);
    assert.ok(got.review_points.includes('Details fehlen – Anzeige öffnen'));
  }
  assert.equal(thin('Vertriebsmitarbeiter Innendienst').result, 'kein_treffer');
  assert.equal(thin('AI Engineer', { contract: 'working_student' }).result, 'ausschluss', 'an exclusion still wins');
  const full = classify(answer({ fit: 3 }), { title: 'AI Engineer', location: 'Remote', remote_model: 'remote', description: 'x'.repeat(400) }, criteria, {}, { today: '2026-12-15' });
  assert.equal(full.result, 'kein_treffer', 'with a real description the fit decides');
});

test('agent rating from 6: at least "Anzeige öffnen", with the rating as a hint; exclusions still win', () => {
  const rated = (agentFit, fields = {}, job = {}) => classify(answer({ fit: 3, remote_share: 'full_remote', ...fields }),
    { title: 'Referent Verwaltung', location: 'Deutschland', description: 'x'.repeat(400), agent_fit: agentFit, ...job }, criteria, {}, { today: '2026-12-15' });
  assert.equal(rated('6.0').result, 'anzeige_oeffnen', 'Postgres hands numeric over as text');
  assert.ok(rated(7.5).notes.includes('Agentensuche: Passung 7,5/10'));
  assert.ok(!rated(8).review_points.includes('Details fehlen – Anzeige öffnen'), 'the text is there');
  assert.ok(rated(8, {}, { description: '' }).review_points.includes('Details fehlen – Anzeige öffnen'));
  assert.equal(rated(5.5).result, 'kein_treffer');
  assert.equal(rated(null).result, 'kein_treffer');
  assert.deepEqual(rated(null).notes.filter((n) => n.startsWith('Agentensuche')), []);
  assert.equal(rated(9, { remote_share: 'onsite' }).result, 'ausschluss');
  assert.equal(rated(9, { fit: 9 }).result, 'treffer', 'a Treffer stays one');
});

test('intermediaries: generic recruiting words or a listed name; a hint only', async () => {
  const { isIntermediary } = await import('../src/lib/posting-checks.js');
  const listed = { recruiter_companies: ['Beispiel Talent'] };
  assert.equal(isIntermediary('Musterwerk Personalvermittlung GmbH', {}), true);
  assert.equal(isIntermediary('Fantasia Recruiting', {}), true);
  assert.equal(isIntermediary('Beispiel Talent', listed), true);
  assert.equal(isIntermediary('Beispiel Talent GmbH', listed), true);
  assert.equal(isIntermediary('Beispiel Talentschmiede AG', listed), false);
  assert.equal(isIntermediary('Musterwerk GmbH', listed), false);
  const got = classify(answer({ remote_share: 'full_remote' }), { title: 'AI Engineer', company: 'Beispiel Talent', location: 'Remote', description: 'x'.repeat(400) }, { ...criteria, ...listed }, {}, { today: '2026-12-15' });
  assert.equal(got.result, 'treffer');
  assert.ok(got.notes.includes('Personalvermittler, Arbeitgeber nicht genannt'));
});
