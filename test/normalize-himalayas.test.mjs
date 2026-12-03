import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectHimalayas } from '../src/lib/collect.js';
import { himalayasRequests } from '../src/lib/himalayas-search.js';
import { himalayasLocation, normalizeHimalayas } from '../src/lib/normalize-himalayas.js';

const page = JSON.parse(readFileSync(new URL('./fixtures/himalayas-page.json', import.meta.url), 'utf8'));
const scope = JSON.parse(readFileSync(new URL('../config/scope.json', import.meta.url), 'utf8'));

test('normalizes a search result and keeps the application link unchanged', () => {
  const job = normalizeHimalayas(page.jobs[0]);
  assert.equal(job.source, 'himalayas');
  assert.equal(job.source_job_id, page.jobs[0].guid);
  assert.equal(job.url, page.jobs[0].applicationLink);
  assert.equal(job.location, 'Germany, Austria, Switzerland + 2 more');
  assert.equal(job.remote_model, 'remote');
  assert.equal(job.employment_type, 'unknown');
  assert.deepEqual([job.salary_min, job.salary_max, job.salary_currency, job.salary_period], [60000, 75000, 'EUR', 'year']);
  assert.equal(job.description, 'Dein Profil\n\n- Erfahrung mit n8n\n\n- Python');
  assert.deepEqual(job.tags, ['N8n Developer', 'Automation Engineer']);
  assert.equal(job.posted_at, new Date(1796200000 * 1000).toISOString());
  assert.equal(job.expires_at, new Date(1801400000 * 1000).toISOString());
});

test('contract type, missing salary and expiry, worldwide', () => {
  const job = normalizeHimalayas(page.jobs[1]);
  assert.equal(job.employment_type, 'freelance');
  assert.equal(job.location, 'Worldwide');
  assert.deepEqual([job.salary_min, job.salary_currency, job.salary_period], [null, null, null]);
  assert.equal(job.expires_at, null);
});

test('location helper', () => {
  assert.equal(himalayasLocation(undefined), 'Worldwide');
  assert.equal(himalayasLocation(['Germany']), 'Germany');
  assert.equal(himalayasLocation(['France', 'Spain', 'Italy', 'Portugal']), 'France, Spain, Italy + 1 more');
});

test('entries without title, https link or guid are dropped', () => {
  assert.equal(normalizeHimalayas({ ...page.jobs[0], title: '' }), null);
  assert.equal(normalizeHimalayas({ ...page.jobs[0], applicationLink: 'javascript:alert(1)' }), null);
  assert.equal(normalizeHimalayas({ ...page.jobs[0], guid: null }), null);
});

test('collects jobs in scope, each job once across queries', () => {
  const jobs = collectHimalayas([page, page], scope);
  assert.deepEqual(jobs.map((j) => j.title), ['AI Automation Engineer (n8n)', 'Freelance Prompt Writer']);
  assert.throws(() => collectHimalayas([{ error: 'rate limited' }], scope), /no "jobs" array/);
});

test('search requests come from the scope config', () => {
  const requests = himalayasRequests(scope);
  assert.ok(requests.length >= 5);
  assert.deepEqual(requests[0], { q: 'n8n', country: 'DE' });
  assert.throws(() => himalayasRequests({}), /queries/);
  assert.throws(() => himalayasRequests({ himalayas_search: { queries: ['x'], country: 'Germany' } }), /country/);
});
