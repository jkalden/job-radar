import assert from 'node:assert/strict';
import test from 'node:test';
import { closedVerdict } from '../src/lib/posting-recheck.js';

const posting = { url: 'https://musterwerk.jobs.personio.de/job/1000001' };

test('closed: 404, 410, a redirect away from the posting, an "archived" page', () => {
  assert.deepEqual(closedVerdict(posting, { status: 404 }), { closed: true, reason: 'HTTP 404' });
  assert.equal(closedVerdict(posting, { status: 410 }).closed, true);
  assert.equal(closedVerdict(posting, { status: 302, location: 'https://musterwerk.jobs.personio.de/' }).closed, true);
  assert.equal(closedVerdict(posting, { status: 200, body: '<h1>Diese Stellenanzeige wurde archiviert.</h1>' }).closed, true);
  assert.equal(closedVerdict(posting, { status: 200, body: '<p>This job is no longer available.</p>' }).closed, true);
  assert.equal(closedVerdict(posting, { status: 200, body: '<div>Die Stelle ist bereits besetzt</div>' }).closed, true);
});

test('open or unknown: a live page, a redirect that keeps the id, errors and server faults', () => {
  assert.deepEqual(closedVerdict(posting, { status: 200, body: '<h1>AI Engineer</h1><p>Jetzt bewerben</p>' }), { closed: false, reason: '' });
  assert.equal(closedVerdict(posting, { status: 301, location: 'https://musterwerk.jobs.personio.de/job/1000001?language=de' }).closed, false);
  // Re-posted under a new number with the same title part: still open.
  const join = { url: 'https://join.com/companies/musterwerk/17003687-ki-automation-engineer' };
  assert.equal(closedVerdict(join, { status: 301, location: 'https://join.com/companies/musterwerk/17043193-ki-automation-engineer' }).closed, false);
  assert.equal(closedVerdict(join, { status: 301, location: 'https://join.com/companies/musterwerk' }).closed, true);
  assert.equal(closedVerdict(posting, { status: 500 }).closed, false);
  assert.equal(closedVerdict(posting, { status: 0 }).closed, false);
  assert.equal(closedVerdict(posting, { status: 429 }).closed, false);
  // Words inside scripts do not count, only the visible page.
  assert.equal(closedVerdict(posting, { status: 200, body: '<script>var t="archived";</script><h1>AI Engineer</h1>' }).closed, false);
});
