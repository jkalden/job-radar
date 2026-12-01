import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { employmentType, normalizeArbeitnow } from '../src/lib/normalize.js';

const page = JSON.parse(readFileSync(new URL('./fixtures/arbeitnow-page.json', import.meta.url), 'utf8'));
const bySlug = (slug) => page.data.find((entry) => entry.slug === slug);

test('employmentType maps the labels Arbeitnow really uses', () => {
  assert.equal(employmentType(['Unbefristeter arbeitsvertrag', 'berufserfahren']), 'permanent');
  assert.equal(employmentType(['Full Time', 'Permanent employment (unbefristeter arbeitsvertrag)']), 'permanent');
  assert.equal(employmentType(['Permanent employment contract (open-ended contract)']), 'permanent');
  assert.equal(employmentType(['Cdi - contrat à durée indéterminée']), 'permanent');
  assert.equal(employmentType(['Befristeter arbeitsvertrag']), 'fixed_term');
  assert.equal(employmentType(['Fixed-term contract (befristeter arbeitsvertrag)', 'Mid']), 'fixed_term');
  assert.equal(employmentType(['fulltime fixed term']), 'fixed_term');
  assert.equal(employmentType(['Freelancer / independent contractor (freiberufler / selbstständiger)']), 'freelance');
  assert.equal(employmentType(['Internship contract (convention de stage)']), 'internship');
  assert.equal(employmentType(['Werkstudent', 'working student']), 'working_student');
  assert.equal(employmentType(['Minijob / marginal employment (minijob)']), 'other');
  assert.equal(employmentType(['Contract']), 'other');
});

test('employmentType says unknown when labels are silent or contradict each other', () => {
  assert.equal(employmentType(['Full Time', 'Mid', 'teamleitung']), 'unknown');
  assert.equal(employmentType(['fulltime permanent', 'internship']), 'unknown');
  assert.equal(employmentType([]), 'unknown');
  assert.equal(employmentType(undefined), 'unknown');
});

test('normalizeArbeitnow builds the unified job', () => {
  assert.deepEqual(normalizeArbeitnow(bySlug('ai-automation-engineer-berlin-100001')), {
    source: 'arbeitnow',
    source_job_id: 'ai-automation-engineer-berlin-100001',
    company: 'Musterwerk Automation GmbH',
    title: 'AI Automation Engineer (m/w/d)',
    location: 'Berlin',
    remote_model: 'remote',
    employment_type: 'permanent',
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_period: null,
    url: 'https://www.arbeitnow.com/jobs/companies/musterwerk-automation-gmbh/ai-automation-engineer-berlin-100001',
    description: 'Deine Aufgaben\n\n- Du baust Workflows mit n8n & Python.\n\n- Du bindest LLMs (Claude) über APIs an.\n\n100 % remote innerhalb Deutschlands.',
    tags: ['IT', 'Automation'],
    posted_at: '2026-11-30T00:53:20.000Z',
    dedupe_key: 'musterwerk automation|ai automation engineer',
  });
});

test('the same posting in two spellings gets the same dedupe key and a clean URL', () => {
  const first = normalizeArbeitnow(bySlug('ai-automation-engineer-berlin-100001'));
  const second = normalizeArbeitnow(bySlug('ai-automation-engineer-remote-100002'));
  assert.equal(second.dedupe_key, first.dedupe_key);
  assert.notEqual(second.source_job_id, first.source_job_id);
  assert.equal(
    second.url,
    'https://www.arbeitnow.com/jobs/companies/musterwerk-automation-gmbh/ai-automation-engineer-remote-100002',
  );
});

test('remote false means unknown, scripts never reach the description', () => {
  const job = normalizeArbeitnow(bySlug('llm-engineer-muenchen-100004'));
  assert.equal(job.remote_model, 'unknown');
  assert.equal(job.employment_type, 'fixed_term');
  assert.equal(job.location, 'München, Bayern, Deutschland');
  assert.ok(!job.description.includes('alert'));
  assert.ok(job.description.includes('für Sprachmodelle'));
});

test('entries without link, title or id are rejected', () => {
  assert.equal(normalizeArbeitnow(bySlug('broken-entry-100006')), null);
  assert.equal(normalizeArbeitnow({ slug: 'x', title: '', url: 'https://example.com/a' }), null);
  assert.equal(normalizeArbeitnow({ title: 'A', url: 'https://example.com/a' }), null);
  assert.equal(normalizeArbeitnow(null), null);
  assert.equal(normalizeArbeitnow('not an object'), null);
});

test('missing optional fields become null, a missing company falls back to a source key', () => {
  const job = normalizeArbeitnow({ slug: 'solo-1', title: 'Automation Engineer', url: 'https://example.com/jobs/solo-1' });
  assert.equal(job.company, null);
  assert.equal(job.location, null);
  assert.equal(job.posted_at, null);
  assert.deepEqual(job.tags, []);
  assert.equal(job.description, '');
  assert.equal(job.dedupe_key, 'arbeitnow:solo-1');
});
