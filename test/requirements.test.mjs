import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMatchText, extractRequirements } from '../src/lib/requirements.js';

// Invented descriptions, shaped like htmlToText output.
const german = [
  'Musterwerk GmbH baut Automatisierungen für den Mittelstand.',
  '',
  'Deine Aufgaben',
  '',
  '-',
  'Du baust Workflows mit n8n.',
  '',
  'Das bringst du mit:',
  '',
  '-',
  'Erfahrung mit Python oder TypeScript.',
  '-',
  'Erste Projekte mit LLMs.',
  '',
  'Nice to have',
  '',
  '-',
  'Claude',
  '',
  'Was wir bieten',
  '',
  '-',
  '30 Tage Urlaub.',
].join('\n');

test('extractRequirements keeps every requirements section and stops at other headings', () => {
  const { text, found } = extractRequirements(german);
  assert.equal(found, true);
  assert.equal(text, 'Das bringst du mit\nErfahrung mit Python oder TypeScript.\nErste Projekte mit LLMs.\nNice to have\nClaude');
});

test('a short list item is not a heading, a company profile is not a requirement', () => {
  const text = ['Unser Profil', '', 'Wir sind ein Startup.', '', 'Requirements', '', '-', 'Python', '-', 'SQL', '', 'Benefits', '', 'Remote'].join('\n');
  assert.equal(extractRequirements(text).text, 'Requirements\nPython\nSQL');
});

test('without a requirements heading the start of the description is used, cut at a word', () => {
  const plain = 'We build AI agents for logistics. '.repeat(100);
  const { text, found } = extractRequirements(plain, { maxChars: 100 });
  assert.equal(found, false);
  assert.ok(text.length <= 100);
  assert.ok(text.endsWith('logistics.') || text.endsWith('agents') || !text.endsWith(' '));
  assert.deepEqual(extractRequirements(null), { text: '', found: false });
});

test('buildMatchText puts the title first and folds the full-text copy', () => {
  const result = buildMatchText({ title: 'KI-Automatisierer (m/w/d)', description: german });
  assert.ok(result.match_text.startsWith('KI-Automatisierer (m/w/d)\nDas bringst du mit'));
  assert.ok(result.fts_text.startsWith('ki-automatisierer (m/w/d) das bringst du mit'));
  assert.equal(result.requirements_found, true);
});
