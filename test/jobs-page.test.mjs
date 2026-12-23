import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ageHours, ageLabel, renderJobsPage } from '../src/lib/jobs-page.js';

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
  assert.match(html, /<tr data-result="treffer" data-sources="Jobicy\|Arbeitgeberseite" data-fit="8" data-rank="0" data-seen="1796796000000" data-gone="0" data-status="offen" data-age="-1">/);
  assert.match(html, /<tr data-result="ausschluss" data-sources="StepStone" data-fit="3" data-rank="4" data-seen="1796709600000" data-gone="1" data-status="offen" data-age="-1">/);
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

test('job page: deadline column, passed deadline counts as gone, status selector and filter (addendum 4)', () => {
  const jobs = [
    { ...JOBS[0], application_deadline: '2026-12-20', deadline_passed: false, application_status: 'beworben' },
    { ...JOBS[0], job_id: 3, application_deadline: '2026-12-01', deadline_passed: true, application_status: null },
  ];
  const html = renderJobsPage(jobs, { generatedAt: '2026-12-09T10:00:00Z' });
  assert.match(html, /<th class="day">Frist<\/th>/);
  assert.match(html, /<span class="">20\.12\.2026<\/span>/);
  assert.match(html, /<span class="late">01\.12\.2026<\/span>/);
  assert.match(html, /Frist abgelaufen/);
  assert.match(html, /data-gone="1" data-status="offen" data-age="-1">/, 'a passed deadline is filtered like a posting no longer online');
  assert.match(html, /data-gone="0" data-status="beworben" data-age="-1">/);
  assert.match(html, /<select class="status" data-job="1" data-v="beworben" aria-label="Bewerbungsstatus">.*<option value="beworben" selected>beworben<\/option>/s);
  assert.match(html, /<option value="gespraech">Gespräch<\/option>/);
  assert.match(html, /<select id="status"><option value="">jeder Status<\/option>.*<option value="any">mit Status<\/option><\/select>/s);
  assert.match(html, /fetch\('\/webhook\/stellen\/status'/);
  assert.match(html, /und älter mit Bewerbungsstatus \(1 mit Status\)/);
  // Still only the page's own script and no external resources.
  assert.equal((html.match(/<script>/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<script src|<link |@import|url\(/);
});

test('status webhook: the secret of the page decides; origin null (the sandboxed page) passes the check (addendum 4)', async () => {
  const { checkStatusRequest, statusAnswer } = await import('../src/lib/jobs-page.js');
  const T = 'a'.repeat(64);
  const ok = (origin, body) => checkStatusRequest({ headers: { origin }, body: { token: T, ...body } });
  assert.deepEqual(ok('null', { job_id: 42, status: 'beworben' }), { ok: true, job_id: '42', status: 'beworben', relevant: '-', token: T }, 'as Chrome sends it from the page');
  // The relevance verdict (2026-12-15) uses the same webhook; the status then stays as it is.
  assert.deepEqual(ok('null', { job_id: 42, relevant: 'ja' }), { ok: true, job_id: '42', status: '-', relevant: 'ja', token: T });
  assert.equal(ok('null', { job_id: 42, relevant: 'offen' }).ok, true);
  for (const relevant of ['vielleicht', '', null, 'JA']) assert.equal(ok('null', { job_id: 42, relevant }).code, 400, String(relevant));
  assert.equal(ok('null', { job_id: 42, status: 'beworben', relevant: 'ja' }).code, 400, 'one change per request');
  assert.equal(ok('http://localhost:5678', { job_id: '42', status: 'offen' }).ok, true);
  assert.equal(ok('http://127.0.0.1:5678', { job_id: 42, status: 'absage' }).ok, true);
  for (const origin of ['https://evil.example', 'http://localhost.evil.example', '', undefined, 'http://localhost:5678/x', 'NULL']) {
    assert.equal(ok(origin, { job_id: 42, status: 'beworben' }).code, 403, String(origin));
  }
  for (const token of [undefined, '', 'a'.repeat(63), 'A'.repeat(64), `${'a'.repeat(63)},`, 42]) {
    assert.equal(ok('null', { job_id: 42, status: 'beworben', token }).code, 403, String(token));
  }
  for (const id of [0, -1, '1; DROP TABLE jobs', 1.5, '', null, '1e3', '9999999999999999']) {
    assert.equal(ok('null', { job_id: id, status: 'beworben' }).code, 400, String(id));
  }
  for (const status of ['hired', '', 'Beworben', null, ['beworben'], 'beworben,absage']) {
    assert.equal(ok('null', { job_id: 42, status }).code, 400, String(status));
  }
  assert.equal(checkStatusRequest({ headers: { origin: 'null' } }).code, 400, 'no body');
  assert.equal(checkStatusRequest(undefined).code, 403);

  // Whether the secret is the stored one is the save query's answer (token_ok).
  const good = ok('null', { job_id: 42, status: 'absage' });
  assert.deepEqual(statusAnswer(good, { token_ok: true, updated: 2 }), { code: 200, body: { ok: true, job_id: 42, status: 'absage', relevant: '-', updated: 2 } });
  assert.equal(statusAnswer(good, { token_ok: true, updated: 0 }).code, 404, 'unknown job id');
  assert.equal(statusAnswer(good, { token_ok: false, updated: 0 }).code, 403, 'wrong secret');
  assert.equal(statusAnswer(good, {}).code, 403, 'no answer from the query');
  assert.deepEqual(statusAnswer(ok('https://evil.example', {}), undefined), { code: 403, body: { ok: false, error: 'Nur von der Stellenliste selbst.' } });
});

test('job page: the secret goes into the page script only when well-formed', () => {
  const T = '0123456789abcdef'.repeat(4);
  assert.match(renderJobsPage([{ ...JOBS[0], status_token: T }]), new RegExp(`token:'${T}'`));
  assert.match(renderJobsPage([{ ...JOBS[0], status_token: "x'};alert(1);//" }]), /token:''/);
  assert.match(renderJobsPage([]), /token:''/);
});

test('jobs page: "Anzeige öffnen" is shown first, a closed posting says why', () => {
  const html = renderJobsPage([
    { job_id: '1', title: 'AI Capability Engineer', company: 'Beispiel GmbH', url: 'https://example.com/1', result: 'anzeige_oeffnen', fit: 3, first_seen_at: '2026-12-15T07:00:00Z', sources: ['LinkedIn'] },
    { job_id: '2', title: 'AI Engineer', company: 'Musterwerk', url: 'https://example.com/2', result: 'geschlossen', closed_reason: 'HTTP 404', fit: 8, first_seen_at: '2026-12-15T07:00:00Z', sources: ['Firmenseiten'] },
  ]);
  assert.ok(html.includes('value="anzeige_oeffnen" checked'));
  assert.ok(html.includes('<span class="pill anzeige_oeffnen">Anzeige öffnen</span>'));
  assert.ok(html.includes('<b>Geschlossen:</b> HTTP 404'));
  assert.ok(!html.includes('value="geschlossen" checked'));
});

test('jobs page: a mark from the agent list says so, a mark by hand does not', () => {
  const html = renderJobsPage([
    { job_id: '1', title: 'AI Engineer', company: 'Musterwerk', url: 'https://example.com/1', result: 'treffer', fit: 8, first_seen_at: '2026-12-15T07:00:00Z', sources: ['Firmenseiten'], relevance: 'ja', relevance_source: 'agent' },
    { job_id: '2', title: 'KI Engineer', company: 'Beispiel AG', url: 'https://example.com/2', result: 'treffer', fit: 7, first_seen_at: '2026-12-15T07:00:00Z', sources: ['Firmenseiten'], relevance: 'nein', relevance_source: 'jens' },
  ]);
  assert.equal((html.match(/<span class="agentmark"/g) ?? []).length, 1);
  assert.ok(html.includes('<option value="ja" selected>relevant: ja</option>'));
});

test('job page: age since the first signal and the "younger than 24 h" filter (addendum 8)', () => {
  const jobs = [
    { ...JOBS[0], job_id: 3, signal_at: '2026-12-09T05:30:00Z', signal_basis: 'mail' },
    { ...JOBS[0], job_id: 4, signal_at: '2026-12-06T10:00:00Z', signal_basis: 'agent' },
  ];
  const html = renderJobsPage(jobs, { generatedAt: '2026-12-09T10:00:00Z' });
  assert.match(html, /data-age="4">[\s\S]*?<td class="day age fresh" title="seit Maileingang">4 h<\/td>/);
  assert.match(html, /data-age="72">[\s\S]*?<td class="day age" title="seit Import der Agentensuche">3 T<\/td>/);
  assert.match(html, /<input type="checkbox" id="fresh"> jünger als 24 h/);
  assert.match(html, /\(!fresh\|\|\(num\(tr,'age'\)>=0&&num\(tr,'age'\)<24\)\)/);
  // Without a known signal: no age, and the filter hides the row.
  assert.match(renderJobsPage(JOBS, { generatedAt: '2026-12-09T10:00:00Z' }), /data-age="-1">[\s\S]*?title="kein Signal in den letzten 14 Tagen">–<\/td>/);
});

test('job page: age labels', () => {
  assert.equal(ageLabel(null), '–');
  assert.equal(ageLabel(0), '0 h');
  assert.equal(ageLabel(47), '47 h');
  assert.equal(ageLabel(48), '2 T');
  assert.equal(ageHours(null, '2026-12-09T10:00:00Z'), null);
  assert.equal(ageHours('2026-12-09T10:30:00Z', '2026-12-09T10:00:00Z'), 0, 'a clock running behind gives 0, not a negative age');
});

test('job page: a posting with a cover letter draft links to it', () => {
  const link = '<a class="badge" href="/webhook/stellen/entwurf?job=1" target="_blank">Entwurf</a>';
  assert.ok(renderJobsPage([{ ...JOBS[0], has_draft: true }]).includes(link));
  assert.ok(!renderJobsPage(JOBS).includes('stellen/entwurf'));
});
