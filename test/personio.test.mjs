import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readCompanyFeeds } from '../src/lib/company-feeds.js';
import { parsePersonioXml, personioCandidates, personioSlugs } from '../src/lib/personio.js';
import { postingKey } from '../src/lib/posting-key.js';
import { createRules, placeOf } from '../src/lib/rules.js';
import { createScopeFilter } from '../src/lib/scope.js';
import { pickFeeds, probeRequests, watchlistRows } from '../src/lib/watchlist.js';

const xml = readFileSync(new URL('./fixtures/personio-feed.xml', import.meta.url), 'utf8');
const scope = createScopeFilter(JSON.parse(readFileSync(new URL('../config/scope.json', import.meta.url), 'utf8')));
const rules = createRules(JSON.parse(readFileSync(new URL('../config/criteria.example.json', import.meta.url), 'utf8')));
const company = { company_id: 7, name: 'Musterwerk GmbH', ats: 'personio', slug: 'musterwerk', initial: true };

test('parses a complete feed', () => {
  const { complete, positions } = parsePersonioXml(xml);
  assert.equal(complete, true);
  assert.deepEqual(positions.map((p) => p.id), ['1001', '1002', '1003']);
  assert.deepEqual(positions[0].offices, ['Musterstadt', 'Remote']);
  assert.equal(positions[0].description, 'Deine Aufgaben\n\n- Workflows mit n8n bauen\n\n- LLMs anbinden\n\nDein Profil\n\nErfahrung mit APIs & JavaScript');
});

test('an error page or a cut-off answer is never a complete feed', () => {
  assert.equal(parsePersonioXml('<!DOCTYPE html><html>Not found</html>').complete, false);
  assert.equal(parsePersonioXml(xml.slice(0, 1200)).complete, false);
  assert.equal(parsePersonioXml(undefined).complete, false);
});

test('reads one run: jobs in scope, one result per company, failures kept apart', () => {
  const { jobs, results } = readCompanyFeeds(
    [{ data: xml }, { error: { message: 'getaddrinfo ENOTFOUND' } }],
    [company, { company_id: 8, name: 'Other', ats: 'personio', slug: 'other', initial: false }],
    scope,
  );
  assert.deepEqual(jobs.map((j) => j.source_job_id), ['personio:musterwerk:1001', 'personio:musterwerk:1002']);
  const first = jobs[0];
  assert.equal(first.company, 'Musterwerk GmbH');
  assert.equal(first.remote_model, 'remote');
  assert.equal(first.employment_type, 'permanent');
  assert.equal(first.initial_load, true);
  assert.equal(first.url, 'https://musterwerk.jobs.personio.de/job/1001');
  assert.deepEqual(first.tags, ['Voll- oder Teilzeit', 'experienced', '2-5 Jahre Erfahrung']);
  assert.deepEqual(results, [
    { company_id: 7, prefix: 'personio:musterwerk:', ok: true, error: null, ids: ['personio:musterwerk:1001', 'personio:musterwerk:1002', 'personio:musterwerk:1003'] },
    { company_id: 8, prefix: 'personio:other:', ok: false, error: 'getaddrinfo ENOTFOUND', ids: [] },
  ]);
});

test('a "Home-Office" office with a hyphen counts as remote and names no place', () => {
  const { jobs } = readCompanyFeeds([{ data: xml.replace('<office>Remote</office>', '<office>Home-Office</office>') }], [company], scope);
  assert.equal(jobs[0].remote_model, 'remote');
  assert.equal(placeOf('Home-Office', {}), 'none');
});

test('structured schedule reaches the rules: "Voll- oder Teilzeit" stays, part-time only goes', () => {
  const { jobs } = readCompanyFeeds([{ data: xml }], [company], scope);
  assert.equal(rules(jobs[0]).outcome, 'rules_passed');
  assert.deepEqual(rules(jobs[1]).reasons.map((r) => r.rule), ['part_time']);
});

test('slugs from links and name candidates', () => {
  assert.deepEqual(personioSlugs('Bewerben: https://acme-gmbh.jobs.personio.de/job/12 oder https://ACME-GMBH.jobs.personio.com/'), ['acme-gmbh']);
  assert.deepEqual(personioCandidates('Musterwerk Digital GmbH').map((c) => c.slug), ['musterwerk-digital', 'musterwerkdigital', 'musterwerk-digital-gmbh', 'musterwerkdigitalgmbh']);
  assert.deepEqual(personioCandidates('DPT').map((c) => c.slug), ['dpt-gmbh', 'dptgmbh']);
  assert.deepEqual(personioCandidates(''), []);
});

test('posting key: same posting across portals, distinct roles stay apart', () => {
  assert.equal(postingKey('Musterwerk GmbH', 'AI Engineer (m/w/d) – remote & deutschlandweit'), postingKey('Musterwerk', 'AI Engineer (m/w/d)'));
  assert.equal(postingKey('Beispiel AG', 'AI Enablement & Automation Engineer (80–100 %, f/m/d)'), postingKey('Beispiel', 'AI Enablement and Automation Engineer'));
  assert.notEqual(postingKey('Beispiel AG', 'Automation Engineer'), postingKey('Beispiel AG', 'Senior Automation Engineer'));
  assert.notEqual(postingKey('Beispiel AG', 'AI Engineer'), postingKey('Andere AG', 'AI Engineer'));
  assert.notEqual(postingKey('Beispiel AG', 'AI Systems Engineer'), postingKey('Beispiel AG', 'AI Capability Engineer'));
  assert.equal(postingKey('', 'AI Engineer'), null);
});

test('watchlist rows: one per company, a known feed address wins, notes in brackets go', () => {
  const rows = watchlistRows([
    { company: 'Musterwerk GmbH (Pflegegruppe)', slug: null },
    { company: 'Musterwerk', slug: 'musterwerk' },
    { company: '', slug: 'x' },
  ], 'seed');
  assert.deepEqual(rows, [{ name: 'Musterwerk', name_key: 'musterwerk', ats: 'personio', slug: 'musterwerk', feed_url: 'https://musterwerk.jobs.personio.de/xml?language=de', origin: 'seed' }]);
});

test('probe: every ATS by full name, first complete non-empty feed wins', () => {
  const requests = probeRequests([{ company_id: 1, name: 'Musterwerk Digital' }, { company_id: 2, name: 'Nirgends AG' }, { company_id: 3, name: 'DPT' }]);
  assert.deepEqual([...new Set(requests.filter((r) => r.company_id === 1).map((r) => r.ats))], ['ashby', 'greenhouse', 'recruitee', 'personio']);
  assert.ok(requests.some((r) => r.url === 'https://api.ashbyhq.com/posting-api/job-board/musterwerkdigital?includeCompensation=true'));
  assert.deepEqual([...new Set(requests.filter((r) => r.company_id === 3).map((r) => r.ats))], ['personio']);
  const responses = requests.map((r) => {
    if (r.company_id === 1 && r.ats === 'personio' && r.slug === 'musterwerkdigital') return { data: xml };
    if (r.company_id === 1 && r.ats === 'ashby') return { data: '{"jobs":[]}' }; // an empty board does not count
    return { error: { message: '404' } };
  });
  assert.deepEqual(pickFeeds(requests, responses), [
    { company_id: 1, ats: 'personio', slug: 'musterwerkdigital', feed_url: 'https://musterwerkdigital.jobs.personio.de/xml?language=de' },
    { company_id: 2, ats: null, slug: null, feed_url: null },
    { company_id: 3, ats: null, slug: null, feed_url: null },
  ]);
});

test('watchlist entry: the feed a job link points to', async () => {
  const { watchlistEntry } = await import('../src/lib/watchlist.js');
  assert.deepEqual(watchlistEntry('https://acme-gmbh.jobs.personio.com/job/1'), { ats: 'personio', slug: 'acme-gmbh', feed_url: 'https://acme-gmbh.jobs.personio.de/xml?language=de' });
  assert.equal(watchlistEntry('https://job-boards.eu.greenhouse.io/acme/jobs/5').slug, 'acme');
  assert.equal(watchlistEntry('https://jobs.ashbyhq.com/acme/e6a6').ats, 'ashby');
  assert.equal(watchlistEntry('https://acme.recruitee.com/o/ai-engineer').feed_url, 'https://acme.recruitee.com/api/offers/');
  for (const [link, ats, slug, feed] of [
    ['https://acme.softgarden.io/job/1/AI-Engineer?l=de', 'softgarden', 'acme', 'https://acme.career.softgarden.de/jobs.feed.json'],
    ['https://acme.career.softgarden.de/jobs/1/AI/', 'softgarden', 'acme', 'https://acme.career.softgarden.de/jobs.feed.json'],
    ['https://acme.teamtailor.com/jobs/1-ai', 'teamtailor', 'acme', 'https://acme.teamtailor.com/jobs.rss?per_page=200'],
    ['https://acme.na.teamtailor.com/jobs/1-ai', 'teamtailor', 'acme.na', 'https://acme.na.teamtailor.com/jobs.rss?per_page=200'],
    ['https://acme.dvinci-hr.com/de/jobs/1/ai', 'dvinci', 'acme.dvinci-hr.com', 'https://acme.dvinci-hr.com/jobPublication/list.json?maxCacheAge=3600'],
    ['https://acme.dvinci.de/', 'dvinci', 'acme.dvinci.de', 'https://acme.dvinci.de/jobPublication/list.json?maxCacheAge=3600'],
    ['https://apply.workable.com/acme/jobs/view/AB12', 'workable', 'acme', 'https://www.workable.com/api/accounts/acme?details=true'],
    ['https://jobs.lever.co/acme/1-2', 'lever', 'acme', 'https://api.lever.co/v0/postings/acme?mode=json'],
    ['https://jobs.eu.lever.co/acme/1-2', 'lever', 'eu/acme', 'https://api.eu.lever.co/v0/postings/acme?mode=json'],
  ]) assert.deepEqual(watchlistEntry(link), { ats, slug, feed_url: feed }, link);
  assert.deepEqual(watchlistEntry('https://join.com/companies/acme/170-ai-engineer'), { ats: 'careers', slug: null, feed_url: 'https://join.com/companies/acme' });
  assert.equal(watchlistEntry('https://acme.breezy.hr/p/7e82-ai').feed_url, 'https://acme.breezy.hr/');
  assert.equal(watchlistEntry('https://acme.example.com/de/jobs/ai-engineer/').feed_url, 'https://acme.example.com/de/jobs/');
  for (const board of ['https://www.linkedin.com/jobs/view/1/', 'https://www.stepstone.de/x.html', 'https://www.arbeitnow.com/jobs/x', 'https://wd103.myworkdaysite.com/x/job/1', 'https://acme.example.com/', null,
    'https://apply.workable.com/j/AB12', 'https://jobs.lever.co/jobgether/1-2', 'https://www.heyjobs.co/de-de/jobs/1', 'https://www.teamtailor.com/', 'https://app.teamtailor.com/companies/x@eu/dashboard']) {
    assert.equal(watchlistEntry(board), null, String(board));
  }
});

test('posting key: spaces in the company and country words in the title do not split a posting', () => {
  assert.equal(postingKey('musterwerklabs', 'Staff AI Engineer - AI/ML | Germany | Remote'), postingKey('Musterwerk Labs', 'Staff AI Engineer - AI/ML | Germany | Remote'));
  assert.equal(postingKey('Musterwerk Labs', 'Staff AI Engineer - AI/ML | United Kingdom | Remote'), postingKey('Musterwerk Labs', 'Staff AI Engineer - AI/ML | Germany | Remote'));
});
