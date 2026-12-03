import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectJobicy } from '../src/lib/collect.js';
import { normalizeJobicy } from '../src/lib/normalize-jobicy.js';

const page = JSON.parse(readFileSync(new URL('./fixtures/jobicy-page.json', import.meta.url), 'utf8'));
const scope = JSON.parse(readFileSync(new URL('../config/scope.json', import.meta.url), 'utf8'));

test('normalizeJobicy builds the unified job', () => {
  const job = normalizeJobicy(page.jobs[0]);
  assert.equal(job.source, 'jobicy');
  assert.equal(job.source_job_id, '900001');
  assert.equal(job.title, 'AI Automation Engineer (n8n & LLMs)');
  assert.equal(job.url, 'https://jobicy.com/jobs/900001-ai-automation-engineer');
  assert.equal(job.remote_model, 'remote');
  assert.equal(job.location, 'Europe');
  assert.equal(job.employment_type, 'unknown', 'full-time says nothing about the contract');
  assert.deepEqual([job.salary_min, job.salary_max, job.salary_currency, job.salary_period], [70000, 90000, 'EUR', 'year']);
  assert.equal(job.posted_at, '2026-12-01T09:15:00.000Z');
  assert.match(job.description, /Requirements/);
  assert.deepEqual(job.tags, ['Engineering', 'Senior']);
  assert.equal(job.dedupe_key, 'musterwerk labs|ai automation engineer n8n llms');
});

test('contract, missing salary and a broken date', () => {
  const job = normalizeJobicy(page.jobs[2]);
  assert.equal(job.employment_type, 'other');
  assert.deepEqual([job.salary_min, job.salary_max, job.salary_currency, job.salary_period], [null, null, null, null]);
  assert.equal(job.posted_at, null);
  assert.equal(normalizeJobicy(page.jobs[3]), null);
  assert.equal(normalizeJobicy(null), null);
});

test('collectJobicy keeps the postings inside the scope and refuses error pages', () => {
  const jobs = collectJobicy([page], scope);
  assert.deepEqual(jobs.map((j) => j.source_job_id), ['900001', '900003']);
  assert.ok(jobs[0].scope_keywords.length > 0);
  assert.throws(() => collectJobicy([{ success: false, jobs: [] }], scope), /Jobicy page 1/);
  assert.throws(() => collectJobicy([{ message: 'rate limited' }], scope), /no "jobs" array/);
});
