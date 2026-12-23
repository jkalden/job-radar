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

// The systems added on 2026-12-23 (field names checked against live answers that day).
const read = (ats, body, slug = 'musterwerk') => readCompanyFeeds([{ data: typeof body === 'string' ? body : JSON.stringify(body) }], [company(ats, { slug })], () => ({ in_scope: true, keywords: [] }));

test('softgarden: schema.org feed, complete only with every announced posting', () => {
  const feed = { '@type': 'DataFeed', numberOfItems: 1, dataFeedElement: [{ '@type': 'DataFeedItem', item: {
    '@type': 'JobPosting', title: 'AI Engineer (m/w/d) &amp; Agents', identifier: { value: 4711 }, datePosted: '2026-12-11T14:20:34.291+01:00', employmentType: ['PART_TIME'],
    description: '<b>Aufgaben</b><ul><li>KI-Agenten mit n8n</li></ul>', url: 'https://musterwerk.career.softgarden.de/jobs/4711/AI-Engineer/',
    jobLocation: { address: { addressLocality: 'Musterstadt', addressCountry: 'DE' } },
  } }] };
  const { jobs: [job], results } = read('softgarden', feed);
  assert.deepEqual([job.source_job_id, job.title, job.location, job.tags, job.posted_at], ['softgarden:musterwerk:4711', 'AI Engineer (m/w/d) & Agents', 'Musterstadt, DE', ['Teilzeit'], '2026-12-11T13:20:34.291Z']);
  assert.match(job.description, /- KI-Agenten mit n8n/);
  assert.deepEqual(results[0].ids, ['softgarden:musterwerk:4711']);
  assert.equal(read('softgarden', { ...feed, numberOfItems: 2 }).results[0].ok, false);
  assert.equal(read('softgarden', { success: false, errorMessage: 'No such client' }).results[0].ok, false);
});

test('teamtailor: RSS with escaped HTML; a cut-off or full page is not complete', () => {
  const item = (id, remote) => `<item><title>Automation &amp; AI Manager</title><description>&lt;p&gt;Prozesse mit n8n&lt;/p&gt;&lt;ul&gt;&lt;li&gt;R&amp;amp;D&lt;/li&gt;&lt;/ul&gt;</description><pubDate>Mon, 21 Dec 2026 16:42:13 +0100</pubDate><link>https://musterwerk.teamtailor.com/jobs/${id}-automation</link><remoteStatus>${remote}</remoteStatus><guid>g-${id}</guid><tt:locations><tt:location><tt:name>HQ</tt:name><tt:city>Musterstadt</tt:city><tt:country>Germany</tt:country></tt:location></tt:locations><tt:department>Operations</tt:department><tt:division/></item>`;
  const rss = (items) => `<?xml version="1.0"?>\n<rss version="2.0"><channel><title>Musterwerk</title>${items}</channel></rss>\n`;
  const { jobs, results } = read('teamtailor', rss(item(1, 'fully') + item(2, 'none')));
  assert.deepEqual([jobs[0].title, jobs[0].url, jobs[0].location, jobs[0].tags], ['Automation & AI Manager', 'https://musterwerk.teamtailor.com/jobs/1-automation', 'Musterstadt, Germany', ['Operations']]);
  assert.equal(jobs[0].description, 'Prozesse mit n8n\n\n- R&D');
  // "none" may just be unset: it must not exclude the posting as on-site.
  assert.deepEqual(jobs.map((j) => j.remote_model), ['remote', 'unknown']);
  assert.deepEqual(results[0].ids, ['teamtailor:musterwerk:g-1', 'teamtailor:musterwerk:g-2']);
  assert.equal(read('teamtailor', rss('')).results[0].ok, true, 'no open job is a complete answer');
  assert.equal(read('teamtailor', rss(item(1, 'fully')).slice(0, -12)).results[0].ok, false);
  assert.equal(read('teamtailor', rss(Array.from({ length: 200 }, (_, i) => item(i, 'none')).join(''))).results[0].ok, false);
});

test('d.vinci: text from its parts, contract and salary from the opening', () => {
  const publication = (extra) => ({
    id: 81, position: 'KI-Manager (m/w/d)', jobPublicationURL: 'https://musterwerk.dvinci-hr.com/de/jobs/81/ki-manager', introduction: null, tasks: '<ul><li>Prozesse automatisieren</li></ul>', profile: '<p>n8n</p>', weOffer: null, closingText: '',
    startDate: null, jobOpening: { locations: [{ name: 'Musterstadt', country: { name: 'Deutschland' } }], contractPeriod: { internalName: 'UNLIMITED', name: 'unbefristet' }, workingTimes: [{ internalName: 'PART_TIME', name: 'Teilzeit' }], createdDate: '2026-12-01T08:00:00Z', department: 'IT', ...extra },
  });
  const [job] = read('dvinci', [publication({ salary: { currency: 'eur', value: { minValue: 60000, maxValue: 70000, unitText: 'YEAR' } } })], 'musterwerk.dvinci-hr.com').jobs;
  assert.deepEqual([job.source_job_id, job.employment_type, job.location, job.tags], ['dvinci:musterwerk.dvinci-hr.com:81', 'permanent', 'Musterstadt, Deutschland', ['IT', 'Teilzeit']]);
  assert.deepEqual([job.salary_min, job.salary_max, job.salary_currency, job.salary_period], [60000, 70000, 'EUR', 'year']);
  assert.equal(job.description, '- Prozesse automatisieren\n\nn8n');
  assert.equal(read('dvinci', [publication({ contractPeriod: { internalName: 'LIMITED', name: 'befristet' } })]).jobs[0].employment_type, 'fixed_term');
  assert.equal(read('dvinci', [publication({ contractPeriod: null, workingTimes: null, locations: null, salary: null })]).jobs[0].employment_type, 'unknown');
  assert.equal(read('dvinci', { error: 'x' }).results[0].ok, false);
});

test('workable: remote flag and working time', () => {
  const { jobs, results } = read('workable', { name: 'Musterwerk', jobs: [
    { title: 'AI Engineer', shortcode: 'AB12', employment_type: 'Full-time', telecommuting: true, url: 'https://apply.workable.com/j/AB12', published_on: '2026-12-11', locations: [{ city: 'Musterstadt', country: 'Germany' }], description: '<p>LLM</p>', department: 'Tech' },
    { title: 'Data Engineer', shortcode: 'CD34', employment_type: 'Part-time', telecommuting: false, url: 'https://apply.workable.com/j/CD34', city: 'Musterstadt', country: 'Germany', description: '' },
  ] });
  assert.deepEqual(jobs.map((j) => [j.remote_model, j.location, j.tags]), [['remote', 'Musterstadt, Germany', ['Tech']], ['unknown', 'Musterstadt, Germany', ['Teilzeit']]]);
  assert.deepEqual(results[0].ids, ['workable:musterwerk:AB12', 'workable:musterwerk:CD34']);
  assert.equal(read('workable', { error: 'not found' }).results[0].ok, false);
});

test('lever: text from body, lists and closing part; salary; links stay links', () => {
  const [job] = read('lever', [{
    id: 'l-1', text: 'Automation Engineer', categories: { commitment: 'Permanent', location: 'Musterstadt', allLocations: ['Musterstadt', 'Remote (Germany)'], department: 'Ops' }, workplaceType: 'remote', createdAt: 1796136691177,
    descriptionPlain: 'Wir automatisieren.', lists: [{ text: 'Profil', content: '<li>n8n</li><li>Python</li>' }], additionalPlain: 'Bis bald\n', hostedUrl: 'https://jobs.eu.lever.co/musterwerk/l-1',
    salaryRange: { currency: 'EUR', interval: 'per-year-salary', min: 65000, max: 80000 },
  }], 'eu/musterwerk').jobs;
  assert.deepEqual([job.source_job_id, job.remote_model, job.employment_type, job.location, job.url], ['lever:eu/musterwerk:l-1', 'remote', 'permanent', 'Musterstadt; Remote (Germany)', 'https://jobs.eu.lever.co/musterwerk/l-1']);
  assert.equal(job.description, 'Wir automatisieren.\n\nProfil\n\n- n8n\n\n- Python\n\nBis bald');
  assert.deepEqual([job.salary_min, job.salary_period, job.posted_at], [65000, 'year', new Date(1796136691177).toISOString()]);
  assert.equal(read('lever', { ok: false, error: 'Document not found' }).results[0].ok, false);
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
