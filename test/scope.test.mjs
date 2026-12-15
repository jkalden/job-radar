import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectArbeitnow } from '../src/lib/collect.js';
import { createMatcher } from '../src/lib/keywords.js';
import { createScopeFilter, keepInScope } from '../src/lib/scope.js';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const page = readJson('./fixtures/arbeitnow-page.json');
const scope = readJson('../config/scope.json');

test('keywords match whole words only', () => {
  const find = createMatcher(['ki', 'ai', 'rag']);
  assert.deepEqual(find('KI-Entwickler (m/w/d)'), ['ki']);
  assert.deepEqual(find('Senior AI Engineer'), ['ai']);
  assert.deepEqual(find('Verkäufer in Kiel, Vertrag ab Mai'), []);
  assert.deepEqual(find('Wir bauen RAG-Pipelines'), ['rag']);
});

test('keywords: wildcards open one side of the word', () => {
  const find = createMatcher(['automatisier*', '*automatisierung', 'prompt engineer']);
  assert.deepEqual(find('Automatisierungsingenieur'), ['automatisier*']);
  assert.deepEqual(find('Prozessautomatisierung'), ['*automatisierung']);
  assert.deepEqual(find('Prompt-Engineer gesucht'), ['prompt engineer']);
  assert.deepEqual(find('Prompt   Engineer'), ['prompt engineer']);
  assert.deepEqual(find('Prompt Engineering'), []);
});

test('keywords: special characters are literal, spelling variants match', () => {
  const find = createMatcher(['make.com', 'c++', 'gebäudeautomation', '', '*']);
  assert.deepEqual(find('Erfahrung mit Make.com'), ['make.com']);
  assert.deepEqual(find('makeXcom'), []);
  assert.deepEqual(find('C++ Entwickler'), ['c++']);
  assert.deepEqual(find('Gebaeudeautomation'), ['gebäudeautomation']);
  assert.deepEqual(createMatcher(undefined)('anything'), []);
});

test('scope: title keywords only count in the title', () => {
  const inScope = createScopeFilter({ title_keywords: ['ai'], text_keywords: ['n8n'] });
  assert.deepEqual(inScope({ title: 'AI Engineer', description: '' }), { in_scope: true, matched: ['ai'], reason: '' });
  assert.deepEqual(inScope({ title: 'Buchhalter', description: 'We are an AI company.' }), { in_scope: false, matched: [], reason: 'kein Stichwort des Marktausschnitts' });
  assert.deepEqual(inScope({ title: 'Buchhalter', description: 'Du pflegst n8n-Workflows.' }), { in_scope: true, matched: ['n8n'], reason: '' });
  assert.deepEqual(inScope({ title: 'Entwickler', tags: ['n8n'] }), { in_scope: true, matched: ['n8n'], reason: '' });
});

test('scope: an excluded title wins over matches', () => {
  const inScope = createScopeFilter(scope);
  assert.equal(inScope({ title: 'Automation Engineer SPS (m/w/d)', description: '' }).in_scope, false);
  assert.equal(inScope({ title: 'Automatisierungstechniker', description: '' }).in_scope, false);
  assert.equal(inScope({ title: 'Automation Engineer n8n', description: '' }).in_scope, true);
});

test('collectArbeitnow keeps the postings inside the scope, with the reason', () => {
  const jobs = collectArbeitnow([page], scope);
  assert.deepEqual(
    jobs.map((job) => job.source_job_id),
    [
      'ai-automation-engineer-berlin-100001',
      'ai-automation-engineer-remote-100002',
      'werkstudent-ki-automatisierung-hamburg-100003',
      'llm-engineer-muenchen-100004',
    ],
  );
  assert.deepEqual(jobs[0].scope_keywords, ['ai', 'automation', 'n8n', 'llms', 'claude', 'ai automation']);
  assert.equal(jobs[0].dedupe_key, jobs[1].dedupe_key);
});

test('collectArbeitnow fails loudly on something that is not an API page', () => {
  assert.throws(() => collectArbeitnow([page, { message: 'Too Many Requests' }], scope), /page 2: no "data" array/);
  assert.throws(() => collectArbeitnow([null], scope), /page 1/);
  assert.deepEqual(collectArbeitnow([], scope), []);
});

test('scope: dropped postings are collected with the reason when asked', () => {
  const inScope = createScopeFilter({ title_keywords: ['ai'], text_keywords: ['n8n'], exclude_title_keywords: ['werkstudent'] });
  const rejects = [];
  const kept = keepInScope([
    { source: 'arbeitnow', source_job_id: '1', title: 'AI Engineer' },
    { source: 'arbeitnow', source_job_id: '2', title: 'Buchhalter' },
    { source: 'arbeitnow', source_job_id: '3', title: 'Werkstudent AI' },
  ], inScope, rejects);
  assert.deepEqual(kept.map((j) => j.source_job_id), ['1']);
  assert.deepEqual(rejects.map((r) => [r.source_job_id, r.reason]), [['2', 'kein Stichwort des Marktausschnitts'], ['3', 'Titel ausgeschlossen: werkstudent']]);
  assert.deepEqual(keepInScope([{ title: 'Buchhalter' }], inScope).length, 0, 'without a list nothing is collected');
});
