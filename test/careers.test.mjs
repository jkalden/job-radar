import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { embeddedAtsLink, findJobLinks, jobFromDetail, NOT_A_POSTING, newDetailPages, readCareerPages, readDetailPages } from '../src/lib/careers.js';
import { robotsAllows, robotsAnswerAllows } from '../src/lib/robots.js';

// Invented pages in the shapes seen on real career sites (own website, join.com, Personio HTML).
const listPage = `<html><body><nav><a href="/de/">Start</a><a href="/en/jobs/">English</a><a href="/de/jobs/">Jobs</a></nav>
<a href="/de/jobs/ai-engineer/">AI Engineer</a> <a href="ai-automation/#apply">Automation</a>
<a href="https://other.example.com/de/jobs/x/">fremd</a> <a href="/files/benefits.pdf">PDF</a> <a href="mailto:jobs@example.com">Mail</a></body></html>`;
const posting = (data) => `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head><body><h1>x</h1></body></html>`;
const company = { company_id: 4, name: 'Musterwerk GmbH', initial: true };

test('job links: below the list page or in a job path, same host, no files, mail or fragments', () => {
  assert.deepEqual(findJobLinks(listPage, 'https://musterwerk.example.com/de/jobs/'), [
    'https://musterwerk.example.com/de/jobs/ai-automation/',
    'https://musterwerk.example.com/de/jobs/ai-engineer/',
  ]);
  const personioLike = '<a href="/job/1000001">AI Engineer</a><a href="/about">About</a><a href="/job/1000002?lang=de">Dev</a>';
  assert.deepEqual(findJobLinks(personioLike, 'https://acme.jobs.personio.com/'), [
    'https://acme.jobs.personio.com/job/1000001',
    'https://acme.jobs.personio.com/job/1000002?lang=de',
  ]);
  assert.deepEqual(findJobLinks('<a href="/companies/acme/170-ai-engineer">x</a><a href="/companies/other/1-y">y</a>', 'https://join.com/companies/acme'), [
    'https://join.com/companies/acme/170-ai-engineer',
  ]);
});

test('detail page with JobPosting data', () => {
  const job = jobFromDetail(posting({
    '@context': 'https://schema.org', '@type': 'JobPosting', title: 'AI Engineer (m/w/d)', description: '<p>Agenten bauen mit <b>Claude</b></p>',
    datePosted: '2026-11-20', employmentType: ['FULL_TIME', 'PART_TIME'], jobLocationType: 'TELECOMMUTE',
    jobLocation: { address: { addressLocality: 'Köln', addressCountry: 'DE' } }, applicantLocationRequirements: { '@type': 'Country', name: 'DE' },
    baseSalary: { currency: 'EUR', value: { minValue: 60000, maxValue: 75000, unitText: 'YEAR' } },
  }), 'https://musterwerk.example.com/de/jobs/ai-engineer/', company);
  assert.equal(job.source, 'watchlist');
  assert.equal(job.source_job_id, 'careers:4:https://musterwerk.example.com/de/jobs/ai-engineer/');
  assert.equal(job.title, 'AI Engineer (m/w/d)');
  assert.equal(job.description, 'Agenten bauen mit Claude');
  assert.equal(job.remote_model, 'remote');
  assert.equal(job.location, 'Köln, DE; DE');
  assert.deepEqual(job.tags, ['Voll- oder Teilzeit']);
  assert.deepEqual([job.salary_min, job.salary_max, job.salary_currency, job.salary_period], [60000, 75000, 'EUR', 'year']);
  assert.equal(job.initial_load, true);
  assert.equal(job.posted_at, '2026-11-20T00:00:00.000Z');
});

test('JobPosting inside @graph, part-time only and contractor are recognized', () => {
  const job = jobFromDetail(posting({ '@graph': [{ '@type': 'Organization' }, { '@type': 'JobPosting', title: 'Prompt Engineer', employmentType: 'PART_TIME', description: 'x' }] }), 'https://a.example.com/job/1', company);
  assert.deepEqual(job.tags, ['Teilzeit']);
  assert.equal(jobFromDetail(posting({ '@type': 'JobPosting', title: 'n8n Developer', employmentType: 'CONTRACTOR' }), 'https://a.example.com/job/2', company).employment_type, 'freelance');
});

test('detail page without JobPosting: read the text only when the heading is a job title', () => {
  const page = '<html><body><nav>Menü</nav><main><h1>KI-Entwickler (m/w/d) – remote</h1><p>Du baust Automatisierungen.</p></main></body></html>';
  const job = jobFromDetail(page, 'https://a.example.com/job/3', company);
  assert.equal(job.title, 'KI-Entwickler (m/w/d) – remote');
  assert.match(job.description, /Du baust Automatisierungen/);
  assert.equal(jobFromDetail('<html><body><h1>Unsere Fachprofile</h1></body></html>', 'https://a.example.com/jobs/fachprofile', company), null);
  assert.equal(jobFromDetail('<script type="application/ld+json">{broken</script><h1>Über uns</h1>', 'https://a.example.com/jobs/x', company), null);
});

test('list pages of one run: ok only with links, failures kept apart', () => {
  const companies = [
    { company_id: 1, name: 'A', feed_url: 'https://a.example.com/de/jobs/' },
    { company_id: 2, name: 'B', feed_url: 'https://b.example.com/karriere' },
    { company_id: 3, name: 'C', feed_url: 'https://c.example.com/jobs' },
  ];
  const results = readCareerPages([{ data: listPage.replace(/musterwerk/g, 'a') }, { data: '<html><a href="/impressum">Impressum</a></html>' }, { error: { message: 'timeout' } }], companies);
  assert.deepEqual(results.map((r) => [r.ok, r.links.length]), [[true, 2], [false, 0], [false, 0]]);
  assert.deepEqual(results[0].ids, ['careers:1:https://a.example.com/de/jobs/ai-automation/', 'careers:1:https://a.example.com/de/jobs/ai-engineer/']);
  assert.match(results[1].error, /no job links found/);
});

test('robots.txt: path rules for all agents, AI crawlers kept out of the whole site', () => {
  const allowAll = 'User-agent: *\nDisallow: /admin\n\nUser-agent: ClaudeBot\nAllow: /';
  assert.deepEqual(robotsAllows(allowAll, '/de/jobs/'), { allowed: true, reason: null });
  assert.equal(robotsAllows(allowAll, '/admin/x').allowed, false);
  assert.equal(robotsAllows('User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /', '/jobs').allowed, false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /\nAllow: /karriere', '/karriere/ai').allowed, true);
  assert.equal(robotsAllows('', '/jobs').allowed, true);
  assert.equal(robotsAllows('User-agent: AhrefsBot\nDisallow: /', '/jobs').allowed, true);
});

test('robots.txt answers: missing allows, unreadable does not', () => {
  const error = (message) => robotsAnswerAllows({ error: { message } }, '/jobs').allowed;
  assert.deepEqual([error('404 - "<!DOCTYPE html>"'), error('401 - "{}"')], [true, true]);
  assert.deepEqual([error('429 - "slow down"'), error('503 - "upstream"'), error('timeout of 30000ms exceeded'), error('4040 ms')], [false, false, false, false]);
  assert.equal(robotsAnswerAllows({ data: 'User-agent: ClaudeBot\nDisallow: /' }, '/jobs').allowed, false);
  assert.equal(robotsAnswerAllows({ data: '' }, '/jobs').allowed, true);
});

test('08: a new company is saved without a feed its robots.txt does not allow', async () => {
  const node = async (name, nodes, input) => {
    globalThis.$ = (n) => ({ all: () => nodes[n].map((json) => ({ json })) });
    globalThis.$input = { all: () => input.map((json) => ({ json })) };
    try {
      return (await import(`../src/nodes/${name}.js`)).run().map((item) => item.json);
    } finally {
      delete globalThis.$;
      delete globalThis.$input;
    }
  };
  const row = (company, url) => ({ company, url, slug: null, watched: ['bekannt'] });
  const items = await node('watchlist-new', {}, [
    row('Musterwerk GmbH', 'https://musterwerk.example/jobs/1'), row('Bekannt GmbH', 'https://bekannt.example/jobs/1'),
    row('Offen AG', 'https://offen.example/jobs/1'), row('Nur Name AG', null)]);
  assert.deepEqual(items.map((i) => [i.name, i.robots_url]), [['Musterwerk GmbH', 'https://musterwerk.example/robots.txt'], ['Offen AG', 'https://offen.example/robots.txt'], ['Nur Name AG', undefined]]);
  const [{ rows }] = await node('watchlist-robots', { 'New companies': items }, [{ data: 'User-agent: GPTBot\nDisallow: /' }, { error: { message: '404 - ""' } }, { error: { message: 'Invalid URL' } }]);
  assert.deepEqual(rows.map((r) => [r.name, r.feed_url, r.ats]), [['Musterwerk GmbH', null, null], ['Offen AG', 'https://offen.example/jobs/', 'careers'], ['Nur Name AG', null, null]]);
  assert.ok(rows.every((r) => !('robots_url' in r)));
  const none = await node('watchlist-new', {}, [{}]);
  assert.deepEqual(none, [{}]);
  assert.deepEqual(await node('watchlist-robots', { 'New companies': none }, [{ error: { message: 'Invalid URL' } }]), [{ rows: [] }]);
});

test('robots.txt wildcards only match what they say', () => {
  const join = 'User-agent: *\nDisallow: /*/lp/';
  assert.equal(robotsAllows(join, '/companies/acme').allowed, true);
  assert.equal(robotsAllows(join, '/companies/lp/x').allowed, false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*?hilite=', '/jobs/ai').allowed, true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*.pdf$', '/jobs/x.pdf').allowed, false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*.pdf$', '/jobs/x.pdf/view').allowed, true);
});

test('a yearly salary given in thousands is read as thousands', () => {
  const job = jobFromDetail(posting({ '@type': 'JobPosting', title: 'Lead Automation Engineer (m/w/d)', baseSalary: { currency: 'EUR', value: { minValue: 75, maxValue: 85, unitText: 'YEAR' } } }), 'https://a.example.com/jobs/lead', company);
  assert.deepEqual([job.salary_min, job.salary_max], [75000, 85000]);
});

test('a career page that links to an ATS asks for a switch; an ATS-hosted page does not', () => {
  const page = '<a href="/de/">Start</a><a href="https://acme.jobs.personio.com/?language=de">Offene Stellen</a>';
  const [result] = readCareerPages([{ data: page }], [{ company_id: 5, name: 'Acme', feed_url: 'https://career.acme.example.com/de/' }]);
  assert.equal(result.ok, false);
  assert.equal(result.switch_to, 'https://acme.jobs.personio.com/?language=de');
  const own = '<a href="https://acme.jobs.personio.com/job/1">AI Engineer</a>';
  const [onAts] = readCareerPages([{ data: own }], [{ company_id: 6, name: 'Acme', feed_url: 'https://acme.jobs.personio.com/' }]);
  assert.deepEqual([onAts.ok, onAts.switch_to], [true, undefined]);
  assert.equal(embeddedAtsLink('<a href="https://app.teamtailor.com/companies/x@eu/dashboard">Login</a>'), null, "Teamtailor's login is no employer");
});

test('detail pages of a run: jobs, pages that are no posting are remembered, failed requests are not', () => {
  const requests = [
    { company_id: 4, name: 'Musterwerk GmbH', url: 'https://a.example.com/jobs/ai-engineer' },
    { company_id: 4, name: 'Musterwerk GmbH', url: 'https://a.example.com/jobs/fachprofile' },
    { company_id: 4, name: 'Musterwerk GmbH', url: 'https://a.example.com/jobs/down' },
    { company_id: 4, name: 'Musterwerk GmbH', url: 'https://a.example.com/jobs/empty' },
  ];
  const pages = [
    { data: posting({ '@type': 'JobPosting', title: 'AI Engineer', description: 'x' }) },
    { data: '<html><body><h1>Unsere Fachprofile</h1></body></html>' },
    { error: 'HTTP 503' },
    { data: undefined },
  ];
  const { jobs, rejects } = readDetailPages(pages, requests);
  assert.deepEqual(jobs.map((j) => j.title), ['AI Engineer']);
  assert.deepEqual(rejects, [{
    source: 'watchlist', source_job_id: 'careers:4:https://a.example.com/jobs/fachprofile', title: '',
    company: 'Musterwerk GmbH', url: 'https://a.example.com/jobs/fachprofile', reason: NOT_A_POSTING,
  }]);
});

test('the weekly report leaves out the pages that are no posting', () => {
  const sql = readFileSync(new URL('../db/queries/weekly-report.sql', import.meta.url), 'utf8');
  assert.equal(sql.split(`r.reason <> '${NOT_A_POSTING}'`).length - 1, 3); // count, reasons, sample
});

test('new detail pages: unknown links only, capped, taken in turns from each company', () => {
  const links = (n, tag) => Array.from({ length: n }, (_, i) => `https://${tag}.example.com/jobs/${i}`);
  const pages = [
    { ok: true, company_id: 1, prefix: 'careers:1:', links: links(10, 'a') },
    { ok: true, company_id: 2, prefix: 'careers:2:', links: links(2, 'b') },
    { ok: false, company_id: 3, prefix: 'careers:3:', links: [] },
    { ok: true, company_id: 4, prefix: 'careers:4:', links: links(3, 'c') },
  ];
  const companies = new Map([[1, { name: 'A', initial: false }], [2, { name: 'B', initial: false }], [4, { name: 'C', initial: true }]]);
  const known = new Set(['careers:1:https://a.example.com/jobs/0']);
  const urls = (list) => list.map((p) => p.url.replace('https://', '').replace('.example.com/jobs/', ':'));
  // Everything fits: the known link is left out, the failed list page gives nothing.
  assert.equal(newDetailPages(pages, known, companies, 100).length, 9 + 2 + 3);
  // Capped: one link per company in turn, so the company with the flood does not take all slots.
  assert.deepEqual(urls(newDetailPages(pages, known, companies, 5)), ['a:1', 'b:0', 'c:0', 'a:2', 'b:1']);
  assert.deepEqual(newDetailPages(pages, known, companies, 1)[0], { company_id: 1, name: 'A', initial: false, url: 'https://a.example.com/jobs/1' });
  assert.deepEqual(newDetailPages([], new Set(), new Map()), []);
});
