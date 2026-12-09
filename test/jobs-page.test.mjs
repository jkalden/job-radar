import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderJobsPage } from '../src/lib/jobs-page.js';

// Invented postings; one carries markup a hostile posting might contain.
const JOBS = [
  {
    job_id: 1, title: 'AI Automation Engineer (m/w/d)', company: 'Musterwerk GmbH', location: 'Remote',
    url: 'https://example.com/jobs/1', first_seen_at: '2026-12-09T06:00:00Z', fit: 8, result: 'treffer',
    reason: 'n8n und LLM-Workflows im Kern.', proof: 'Projekt A', gap: 'Kein Kubernetes', exclusions: [],
    review_points: [], notes: ['befristet'], title_only: false, sources: ['Jobicy', 'Arbeitgeberseite'],
  },
  {
    job_id: 2, title: '<script>alert(1)</script>"Engineer"', company: 'Evil & Co', location: null,
    url: 'javascript:alert(1)', first_seen_at: '2026-12-08T06:00:00Z', fit: 3, result: 'ausschluss',
    reason: '<img src=x onerror=alert(1)>', exclusions: ['vor Ort'], review_points: [], notes: [],
    title_only: true, gone_at: '2026-12-09T05:00:00Z', sources: ['StepStone'],
  },
];

test('job page: escapes every value and links only http(s)', () => {
  const html = renderJobsPage(JOBS, { generatedAt: '2026-12-09T10:00:00Z' });
  assert.doesNotMatch(html, /<script>alert|<img src=x|href="javascript:/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;Engineer&quot;/);
  assert.match(html, /Evil &amp; Co/);
  assert.match(html, /<a href="https:\/\/example\.com\/jobs\/1" target="_blank" rel="noopener noreferrer">AI Automation Engineer/);
  // Only the page's own script, no external resources.
  assert.equal((html.match(/<script>/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<script src|<link |@import|url\(/);
});

test('job page: results, sources, badges and the default filter', () => {
  const html = renderJobsPage(JOBS, { generatedAt: '2026-12-09T10:00:00Z' });
  assert.match(html, /<tr data-result="treffer" data-sources="Jobicy\|Arbeitgeberseite" data-fit="8" data-rank="0" data-seen="1796796000000" data-gone="0">/);
  assert.match(html, /<tr data-result="ausschluss" data-sources="StepStone" data-fit="3" data-rank="3" data-seen="1796709600000" data-gone="1">/);
  assert.match(html, /<option value="fit">Beste Eignung zuerst<\/option>/);
  assert.match(html, /get\('sort'\)==='fit'/);
  assert.match(html, /value="treffer" checked> Treffer \(1\)/);
  assert.match(html, /value="ausschluss"> Ausschluss \(1\)/);
  assert.match(html, /<option value="Arbeitgeberseite">/);
  assert.match(html, /nur nach Titel/);
  assert.match(html, /nicht mehr online/);
  assert.match(html, /<b>Ausschluss:<\/b> vor Ort/);
  assert.match(html, /2 bewertete Stellen der letzten 30 Tage, Stand 09\.12\.26, 11:00/);
});

test('job page: an empty query result still gives a page', () => {
  const html = renderJobsPage([{}], { generatedAt: '2026-12-09T10:00:00Z' });
  assert.match(html, /0 bewertete Stellen/);
  assert.match(html, /<tbody><\/tbody>/);
});
