import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parsePersonioXml, personioCandidates, personioSlugs, readPersonioFeeds } from '../src/lib/personio.js';
import { postingKey } from '../src/lib/posting-key.js';
import { createRules } from '../src/lib/rules.js';
import { createScopeFilter } from '../src/lib/scope.js';
import { pickFeeds, probeRequests, watchlistRows } from '../src/lib/watchlist.js';

const xml = readFileSync(new URL('./fixtures/personio-feed.xml', import.meta.url), 'utf8');
const scope = createScopeFilter(JSON.parse(readFileSync(new URL('../config/scope.json', import.meta.url), 'utf8')));
const rules = createRules(JSON.parse(readFileSync(new URL('../config/criteria.example.json', import.meta.url), 'utf8')));
const company = { company_id: 7, name: 'Musterwerk GmbH', slug: 'musterwerk', initial: true };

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
  const { jobs, results } = readPersonioFeeds(
    [{ data: xml }, { error: { message: 'getaddrinfo ENOTFOUND' } }],
    [company, { company_id: 8, name: 'Other', slug: 'other', initial: false }],
    scope,
  );
  assert.deepEqual(jobs.map((j) => j.source_job_id), ['musterwerk:1001', 'musterwerk:1002']);
  const first = jobs[0];
  assert.equal(first.company, 'Musterwerk GmbH');
  assert.equal(first.remote_model, 'remote');
  assert.equal(first.employment_type, 'permanent');
  assert.equal(first.initial_load, true);
  assert.equal(first.url, 'https://musterwerk.jobs.personio.de/job/1001');
  assert.deepEqual(first.tags, ['Voll- oder Teilzeit', 'experienced', '2-5 Jahre Erfahrung']);
  assert.deepEqual(results, [
    { company_id: 7, slug: 'musterwerk', ok: true, error: null, ids: ['1001', '1002', '1003'] },
    { company_id: 8, slug: 'other', ok: false, error: 'getaddrinfo ENOTFOUND', ids: [] },
  ]);
});

test('structured schedule reaches the rules: "Voll- oder Teilzeit" stays, part-time only goes', () => {
  const { jobs } = readPersonioFeeds([{ data: xml }], [company], scope);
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
  assert.equal(postingKey('Firma GmbH', 'AI Engineer (m/w/d) – remote & deutschlandweit'), postingKey('Firma', 'AI Engineer (m/w/d)'));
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
  assert.deepEqual(rows, [{ name: 'Musterwerk', name_key: 'musterwerk', slug: 'musterwerk', origin: 'seed' }]);
});

test('pick feeds: first complete feed per company, a slug is never taken twice', () => {
  const requests = probeRequests([{ company_id: 1, name: 'Musterwerk Digital' }, { company_id: 2, name: 'Nirgends AG' }]);
  const responses = requests.map((r) => (r.company_id === 1 && r.slug === 'musterwerkdigital' ? { data: xml } : { error: { message: '404' } }));
  assert.deepEqual(pickFeeds(requests, responses), [{ company_id: 1, slug: 'musterwerkdigital' }, { company_id: 2, slug: null }]);
});
