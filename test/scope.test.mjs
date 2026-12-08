import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectArbeitnow } from '../src/lib/collect.js';
import { createMatcher } from '../src/lib/keywords.js';
import { createScopeFilter } from '../src/lib/scope.js';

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
  assert.deepEqual(inScope({ title: 'AI Engineer', description: '' }), { in_scope: true, matched: ['ai'] });
  assert.deepEqual(inScope({ title: 'Buchhalter', description: 'We are an AI company.' }), { in_scope: false, matched: [] });
  assert.deepEqual(inScope({ title: 'Buchhalter', description: 'Du pflegst n8n-Workflows.' }), { in_scope: true, matched: ['n8n'] });
  assert.deepEqual(inScope({ title: 'Entwickler', tags: ['n8n'] }), { in_scope: true, matched: ['n8n'] });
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
