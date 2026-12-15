import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FEED_URLS, readCompanyFeeds } from '../src/lib/company-feeds.js';
import { createRules } from '../src/lib/rules.js';
import { createScopeFilter } from '../src/lib/scope.js';

// Invented answers in the shape of the real interfaces (field names checked against live answers on 2026-12-07).
const scope = createScopeFilter(JSON.parse(readFileSync(new URL('../config/scope.json', import.meta.url), 'utf8')));
const rules = createRules(JSON.parse(readFileSync(new URL('../config/criteria.example.json', import.meta.url), 'utf8')));
const company = (ats, extra = {}) => ({ company_id: 1, name: 'Musterwerk GmbH', ats, slug: 'musterwerk', initial: false, ...extra });

const greenhouse = {
  jobs: [{
    id: 501, title: 'AI Automation Engineer', absolute_url: 'https://job-boards.eu.greenhouse.io/musterwerk/jobs/501',
    location: { name: 'Remote, Germany' }, first_published: '2026-12-01T10:00:00-05:00', updated_at: '2026-12-02T10:00:00-05:00',
    content: '&lt;h2&gt;Your profile&lt;/h2&gt;&lt;ul&gt;&lt;li&gt;n8n and LLMs&lt;/li&gt;&lt;/ul&gt;', departments: [{ name: 'Operations' }],
  }],
  meta: { total: 1 },
};
const ashby = {
  apiVersion: '1',
  jobs: [
    { id: 'a-1', title: 'Applied AI Engineer', isListed: true, employmentType: 'FullTime', workplaceType: 'Remote', isRemote: true, location: 'Berlin',
      secondaryLocations: [{ location: 'Remote (Germany)' }], jobUrl: 'https://jobs.ashbyhq.com/musterwerk/a-1', descriptionPlain: 'Build LLM agents with Python.',
      publishedAt: '2026-12-03T09:00:00.000+00:00', compensation: { compensationTierSummary: '€70K – €90K' } },
    { id: 'a-2', title: 'Office Manager', isListed: true, employmentType: 'PartTime', workplaceType: 'OnSite', location: 'Berlin', jobUrl: 'https://jobs.ashbyhq.com/musterwerk/a-2', descriptionPlain: 'Office.' },
    { id: 'a-3', title: 'Hidden AI Role', isListed: false, jobUrl: 'https://jobs.ashbyhq.com/musterwerk/a-3' },
  ],
};
const recruitee = {
  offers: [{
    id: 77, title: 'KI-Automatisierer (m/w/d)', status: 'published', remote: true, hybrid: false, on_site: false,
    employment_type_code: 'parttime_permanent', location: 'Remote job', country: 'Germany',
    careers_url: 'https://musterwerk.recruitee.com/o/ki-automatisierer', description: '<p>Prozesse mit KI automatisieren.</p>',
    requirements: '<ul><li>n8n</li></ul>', published_at: '2026-12-01 08:00:00 UTC', salary: { min: 3000, max: 3500, currency: 'eur', period: 'month' },
  }],
};

test('feed addresses per interface', () => {
  assert.equal(FEED_URLS.greenhouse('acme'), 'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true');
  assert.equal(FEED_URLS.ashby('acme'), 'https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true');
  assert.equal(FEED_URLS.recruitee('acme'), 'https://acme.recruitee.com/api/offers/');
});

test('greenhouse: escaped HTML becomes text, ids get the feed prefix', () => {
  const { jobs, results } = readCompanyFeeds([{ data: JSON.stringify(greenhouse) }], [company('greenhouse')], scope);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].source, 'watchlist');
  assert.equal(jobs[0].source_job_id, 'greenhouse:musterwerk:501');
  assert.equal(jobs[0].description, 'Your profile\n\n- n8n and LLMs');
  assert.equal(jobs[0].url, 'https://job-boards.eu.greenhouse.io/musterwerk/jobs/501');
  assert.deepEqual(results[0], { company_id: 1, prefix: 'greenhouse:musterwerk:', ok: true, error: null, ids: ['greenhouse:musterwerk:501'] });
});

test('ashby: unlisted jobs are neither shown nor counted, work mode and type are read', () => {
  const { jobs, results } = readCompanyFeeds([{ data: ashby }], [company('ashby', { initial: true })], scope);
  assert.deepEqual(jobs.map((j) => j.title), ['Applied AI Engineer']);
  assert.equal(jobs[0].remote_model, 'remote');
  assert.equal(jobs[0].employment_type, 'permanent');
  assert.equal(jobs[0].location, 'Berlin, Remote (Germany)');
  assert.equal(jobs[0].initial_load, true);
  assert.ok(jobs[0].tags.includes('€70K – €90K'));
  assert.deepEqual(results[0].ids, ['ashby:musterwerk:a-1', 'ashby:musterwerk:a-2']);
});

test('recruitee: part-time and a monthly salary reach the rules', () => {
  const { jobs } = readCompanyFeeds([{ data: JSON.stringify(recruitee) }], [company('recruitee')], scope);
  assert.equal(jobs[0].remote_model, 'remote');
  assert.deepEqual([jobs[0].salary_min, jobs[0].salary_max, jobs[0].salary_currency, jobs[0].salary_period], [3000, 3500, 'EUR', 'month']);
  assert.equal(jobs[0].description, 'Prozesse mit KI automatisieren.\n\n- n8n');
  assert.deepEqual(rules(jobs[0]).reasons.map((r) => r.rule).sort(), ['part_time', 'salary']);
});

test('a failed or broken answer never counts as complete', () => {
  const { results } = readCompanyFeeds(
    [{ error: { message: '429 Too Many Requests' } }, { data: '<!DOCTYPE html><p>Maintenance</p>' }, { data: '{"jobs": null}' }],
    [company('greenhouse'), company('ashby', { company_id: 2 }), company('recruitee', { company_id: 3 })],
    scope,
  );
  assert.deepEqual(results.map((r) => [r.ok, r.ids.length]), [[false, 0], [false, 0], [false, 0]]);
  assert.equal(results[0].error, '429 Too Many Requests');
  assert.match(results[1].error, /not a ashby feed/);
});

test('watchlist: a link to a mailbox (StepStone alert postings) is never a career page', async () => {
  const { watchlistEntry, watchlistRows } = await import('../src/lib/watchlist.js');
  assert.equal(watchlistEntry('https://mail.google.com/mail/#all/1a2b3c'), null);
  assert.equal(watchlistEntry('https://accounts.google.com/v3/signin/identifier'), null);
  for (const board of ['https://workeer.de/en/jobs/1', 'https://www.hays.de/jobsuche/x', 'https://dailyremote.com/remote-job/x', 'https://startupjobs.htgf.de/companies/x/jobs/1']) assert.equal(watchlistEntry(board), null, board);
  assert.deepEqual(watchlistRows([{ company: 'Musterwerk GmbH', url: 'https://mail.google.com/mail/#all/1a2b3c' }], 'found').map((r) => r.feed_url), [null]);
  assert.deepEqual(watchlistRows([{ company: '12345 Musterstadt', url: '' }], 'found'), []);
});
