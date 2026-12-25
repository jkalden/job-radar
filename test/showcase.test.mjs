import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderJobsPage } from '../src/lib/jobs-page.js';
import { formatInstant } from '../src/lib/telegram.js';

const { generated_at: generatedAt, jobs, instant } = JSON.parse(readFileSync('test/fixtures/showcase.json', 'utf8'));

test('showcase: invented postings only, and both README images can be built from them', () => {
  for (const job of jobs) assert.match(new URL(job.url).hostname, /\.example$/, job.title);
  const html = renderJobsPage(jobs, { generatedAt });
  const { text, job_ids } = formatInstant({ jobs: instant.map((id) => jobs.find((job) => job.job_id === id)) });
  assert.deepEqual(job_ids, instant);
  assert.match(text, /1 neuer Treffer, 1 neuer Prüffall/);
  assert.doesNotMatch(html + text, /undefined|NaN/);
});
