import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml, formatDigest, formatError, formatInstant, redactUrls, truncate } from '../src/lib/telegram.js';

const job = (overrides) => ({
  job_id: '1',
  title: 'AI Automation Engineer (m/w/d)',
  company: 'Musterwerk Automation GmbH',
  location: 'Berlin',
  remote_model: 'remote',
  employment_type: 'permanent',
  url: 'https://jobs.example.com/view/1',
  ...overrides,
});

test('escapeHtml and truncate', () => {
  assert.equal(escapeHtml('<b>R&D</b> "x"'), '&lt;b&gt;R&amp;D&lt;/b&gt; &quot;x&quot;');
  assert.equal(escapeHtml(null), '');
  assert.equal(truncate('  a \n b  ', 10), 'a b');
  assert.equal(truncate('abcdefghij', 5), 'abcd…');
  assert.equal(truncate(undefined, 5), '');
});

test('redactUrls removes query strings and fragments', () => {
  assert.equal(
    redactUrls('GET https://jobs.example.com/comm/view/1?trackingId=abc&token=secret#x failed, see https://example.org/a'),
    'GET https://jobs.example.com/comm/view/1?… failed, see https://example.org/a',
  );
});

test('error report is short, escaped and free of URL parameters', () => {
  const text = formatError({
    workflow: { id: '7', name: 'Fetch <Arbeitnow>' },
    execution: {
      id: 231,
      lastNodeExecuted: 'HTTP Request',
      error: { message: `Request to https://api.example.com/jobs?api_key=abc123 failed: ${'timeout '.repeat(200)}` },
    },
  });
  assert.ok(text.startsWith('<b>⚠️ Job-Radar: Fehler</b>\nWorkflow: Fetch &lt;Arbeitnow&gt;\nNode: HTTP Request\nMeldung: Request to https://api.example.com/jobs?… failed'));
  assert.ok(!text.includes('abc123'));
  assert.ok(text.endsWith('Ausführung: 231'));
  assert.ok(text.length < 800);
  assert.equal(formatError({}), '<b>⚠️ Job-Radar: Fehler</b>\nWorkflow: unbekannt\nNode: unbekannt\nMeldung: keine');
});

// ---------------------------------------------------------------- digest

const okStatus = {
  sources: [{ name: 'Arbeitnow', ok: true }, { name: 'Jobicy', ok: true }],
  feeds: { active: 5, failed: [] },
  budget: { spent_usd: 0.42, budget_usd: 10.5, exhausted: false },
  waiting: 0,
};
const rec = (overrides) => job({
  fit: 8,
  reason: 'Baut KI-Anwendungen mit Python und LLMs, komplett remote.',
  remote_share: 'full_remote',
  open_points: ['Berufsjahre unklar'],
  company_summary: 'Entwickelt <Software> für Arztpraxen.',
  salary_stated: false,
  salary_max_eur_per_year: 0,
  source_name: 'Personio',
  initial_load: false,
  ...overrides,
});

test('digest: company, title, link, fit sentence and open points per job', () => {
  const [message] = formatDigest({ dateLabel: '08.12.2026', jobs: [rec()], status: okStatus });
  assert.equal(message, [
    '<b>Job-Radar · 08.12.2026</b>\n1 neue passende Stelle',
    '<b>1. AI Automation Engineer (m/w/d)</b>\nMusterwerk Automation GmbH · 100 % remote · via Personio\nFirma: Entwickelt &lt;Software&gt; für Arztpraxen.\nPassung 8/10: Baut KI-Anwendungen mit Python und LLMs, komplett remote.\nOffen: Gehalt unbekannt, Berufsjahre unklar\n<a href="https://jobs.example.com/view/1">Zur Anzeige</a>',
    'Quellen ok: Arbeitnow, Jobicy (5 Firmenfeeds)\nKI-Bewertung: 0,42 $ von 10,50 $ diesen Monat',
  ].join('\n\n'));
});

test('digest: a stated salary is not "unknown", an unclear home office is named', () => {
  const [withSalary] = formatDigest({ dateLabel: 'x', jobs: [rec({ salary_stated: true, open_points: [] })], status: okStatus });
  assert.ok(!withSalary.includes('Offen:'));
  const [unclear] = formatDigest({ dateLabel: 'x', jobs: [rec({ remote_share: 'unknown', open_points: [] })], status: okStatus });
  assert.ok(unclear.includes('Offen: Gehalt unbekannt, Homeoffice-Anteil unklar'));
});

test('digest: no padding, "Erstbestand" comes last and is marked', () => {
  const [message] = formatDigest({ dateLabel: 'x', jobs: [rec(), rec({ job_id: '2', title: 'Data Engineer', initial_load: true })], status: okStatus });
  assert.ok(message.includes('1 neue passende Stelle, 1 aus dem Erstbestand neu beobachteter Firmen'));
  assert.ok(message.indexOf('<b>Erstbestand (einmalig)</b>') < message.indexOf('<b>2. Data Engineer</b>'));
});

test('digest: "nothing new" only when every source ran', () => {
  assert.ok(formatDigest({ dateLabel: 'x', jobs: [], status: okStatus })[0].includes('Heute keine neuen passenden Stellen. Alle Quellen liefen.'));
  const failed = { ...okStatus, sources: [{ name: 'Arbeitnow', ok: true }, { name: 'Jobicy', ok: false, last_success: '06.12. 07:07', error: 'HTTP 503 https://jobicy.com/api?token=x' }] };
  const [message] = formatDigest({ dateLabel: 'x', jobs: [], status: failed });
  assert.ok(message.includes('Keine neuen passenden Stellen gefunden. Achtung: nicht alles lief, siehe unten.'));
  assert.ok(message.includes('⚠️ Jobicy: letzter erfolgreicher Abruf 06.12. 07:07 (HTTP 503 https://jobicy.com/api?…)'));
  const feeds = formatDigest({ dateLabel: 'x', jobs: [], status: { ...okStatus, feeds: { active: 5, failed: ['Musterwerk'] } } })[0];
  assert.ok(feeds.includes('⚠️ Firmenfeeds mit Fehler: Musterwerk'));
  const thin = formatDigest({ dateLabel: 'x', jobs: [rec({ confidence: 'low' })], status: okStatus })[0];
  assert.ok(thin.includes('Passung 8/10, nur nach Titel: '));
  const mails = formatDigest({ dateLabel: 'x', jobs: [], status: { ...okStatus, mails: { unreadable: 2, providers: ['linkedin'] } } })[0];
  assert.ok(mails.includes('⚠️ 2 Alert-Mails ohne erkennbare Stellen (linkedin): Format geändert?'));
  assert.ok(mails.includes('Achtung: nicht alles lief'));
});

test('digest: an expired Gmail token is a failed source with a reconnect hint, never "nothing new"', () => {
  const expired = { ...okStatus, sources: [{ name: 'Alert-Mails', ok: false, last_success: '15.12. 07:12', error: 'Authorization failed - please check your credentials (invalid_grant)' }] };
  const [message] = formatDigest({ dateLabel: 'x', jobs: [], status: expired });
  assert.ok(!message.includes('Heute keine neuen passenden Stellen. Alle Quellen liefen.'));
  assert.ok(message.includes('Achtung: nicht alles lief'));
  assert.ok(message.includes('⚠️ Alert-Mails: letzter erfolgreicher Abruf 15.12. 07:12'));
  assert.ok(message.includes('Gmail-Zugang abgelaufen: in n8n bei „Google account“'));
  // The wording of n8n itself.
  const n8n = { ...okStatus, sources: [{ name: 'Alert-Mails', ok: false, error: 'The credential "Google account" needs to be reconnected.' }] };
  assert.ok(formatDigest({ dateLabel: 'x', jobs: [], status: n8n })[0].includes('Gmail-Zugang abgelaufen'));
  // An ordinary outage gets no reconnect hint.
  const outage = { ...okStatus, sources: [{ name: 'Alert-Mails', ok: false, last_success: '15.12. 07:12', error: 'HTTP 503' }] };
  assert.ok(!formatDigest({ dateLabel: 'x', jobs: [], status: outage })[0].includes('neu verbinden'));
});

test('digest: reminds of the Gmail expiry the day before and on the day, else not', () => {
  const digest = (gmail) => formatDigest({ dateLabel: 'x', jobs: [], status: { ...okStatus, gmail } })[0];
  const expires = '29.12. gegen 12:55';
  assert.ok(digest({ due: 'tomorrow', expires }).includes('⏰ Gmail-Zugang läuft morgen ab (29.12. gegen 12:55 Uhr): in n8n bei „Google account“'));
  const today = digest({ due: 'today', expires });
  assert.ok(today.includes('⏰ Gmail-Zugang läuft heute ab (29.12. gegen 12:55 Uhr)'));
  assert.ok(today.includes('Alle Quellen liefen.'), 'a reminder is no outage');
  assert.ok(digest({ due: 'unknown', expires: null }).includes('Unbekannt, wann zuletzt verbunden wurde'));
  for (const gmail of [{ due: null, expires }, null, undefined]) assert.ok(!digest(gmail).includes('Gmail'));
});

test('digest: exhausted budget and unscored jobs are visible', () => {
  const exhausted = { ...okStatus, budget: { spent_usd: 10.6, budget_usd: 10.5, exhausted: true }, waiting: 34 };
  const [message] = formatDigest({ dateLabel: 'x', jobs: [], status: exhausted });
  assert.ok(message.includes('⚠️ Budget erschöpft: 34 Stellen warten auf die Bewertung'));
  assert.ok(message.includes('Achtung: nicht alles lief'));
  const waiting = formatDigest({ dateLabel: 'x', jobs: [], status: { ...okStatus, waiting: 12 } })[0];
  assert.ok(waiting.includes('⚠️ 12 Stellen sind noch nicht bewertet'));
});

test('digest: a posting to open shows the agent rating, no other hint', () => {
  const [message] = formatDigest({ dateLabel: 'x', status: okStatus, jobs: [rec({ result: 'anzeige_oeffnen', notes: ['befristet', 'Agentensuche: Passung 8/10'] })] });
  assert.ok(message.includes('1 × „Anzeige öffnen“'));
  assert.ok(message.includes('\nHinweis: Agentensuche: Passung 8/10\n') && !message.includes('befristet'));
});

test('digest treats posting and model text as untrusted, links only http(s)', () => {
  const [message] = formatDigest({
    dateLabel: 'x',
    status: okStatus,
    jobs: [rec({
      title: 'Engineer <a href="https://evil.example.com">click</a> & more',
      company: '<b>Evil</b>',
      reason: 'Passt <i>perfekt</i>',
      open_points: ['<script>'],
      url: 'https://jobs.example.com/view/1?a=1&b="2"',
    })],
  });
  assert.ok(message.includes('Engineer &lt;a href=&quot;https://evil.example.com&quot;&gt;click&lt;/a&gt; &amp; more'));
  assert.ok(message.includes('&lt;b&gt;Evil&lt;/b&gt;') && message.includes('Passt &lt;i&gt;perfekt&lt;/i&gt;') && message.includes('&lt;script&gt;'));
  assert.ok(message.includes('href="https://jobs.example.com/view/1?a=1&amp;b=&quot;2&quot;"'));
  for (const url of ['javascript:alert(1)', null]) assert.ok(!formatDigest({ dateLabel: 'x', jobs: [rec({ url })], status: okStatus })[0].includes('<a '));
});

test('a long digest is split between jobs and every part fits into one message', () => {
  const jobs = Array.from({ length: 40 }, (_, index) => rec({ job_id: String(index), title: `Automation Engineer ${index} ${'x'.repeat(120)}` }));
  const messages = formatDigest({ dateLabel: '30.11.2026', jobs, total: 55, status: okStatus });
  assert.ok(messages.length > 1);
  for (const message of messages) assert.ok(message.length <= 4096);
  assert.ok(messages[0].startsWith(`<b>Job-Radar · 30.11.2026 (1/${messages.length})</b>\n40 neue passende Stellen (insgesamt 55, der Rest folgt morgen)`));
  const numbers = messages.join('\n').match(/<b>(\d+)\. /g).map((text) => Number(text.match(/\d+/)[0]));
  assert.deepEqual(numbers, Array.from({ length: 40 }, (_, index) => index + 1));
});

test('digest: a late delivery says so', () => {
  const [message] = formatDigest({ dateLabel: 'x', jobs: [], status: okStatus, lateSince: '08:00' });
  assert.ok(message.startsWith('<b>Job-Radar · x</b>\n⚠️ Verspätet, geplant war 08:00 Uhr (Rechner aus oder Zustellung fehlgeschlagen).\nHeute keine neuen passenden Stellen.'));
});

test('digest: names what was already reported instantly', () => {
  const [message] = formatDigest({ dateLabel: 'x', jobs: [], status: { ...okStatus, instant: 3 } });
  assert.ok(message.startsWith('<b>Job-Radar · x</b>\nHeute keine weiteren passenden Stellen. Alle Quellen liefen.\nSeit der letzten Morgenmeldung schon sofort gemeldet: 3\n'));
});

// ---------------------------------------------------------------- instant report

const fresh = (overrides) => rec({ result: 'treffer', signal_hours: 2, apply_by: '20.12. 11:49', apply_by_passed: false, ...overrides });

test('instant report: signal age and "bewerben bis" per job, Prüffall with its question', () => {
  const { text, job_ids } = formatInstant({ jobs: [
    fresh(),
    fresh({ job_id: '2', title: 'LLM Engineer', result: 'prueffall', signal_hours: 0, review_points: ['Wie viele Bürotage?'], notes: ['befristet'], reason: 'Passt <gut>.', fit: 7 }),
  ] });
  assert.equal(text, [
    '<b>Job-Radar · Sofortmeldung</b>\n1 neuer Treffer, 1 neuer Prüffall',
    '<b>1. AI Automation Engineer (m/w/d)</b>\nMusterwerk Automation GmbH · via Personio\nSignal vor 2 h · bewerben bis 20.12. 11:49\nPassung 8/10: Baut KI-Anwendungen mit Python und LLMs, komplett remote.\n<a href="https://jobs.example.com/view/1">Anzeige öffnen</a>',
    '<b>2. LLM Engineer</b>\nMusterwerk Automation GmbH · via Personio\nSignal vor weniger als 1 h · bewerben bis 20.12. 11:49\nPassung 7/10: Passt &lt;gut&gt;.\nZu klären: Wie viele Bürotage?\nHinweis: befristet\n<a href="https://jobs.example.com/view/1">Anzeige öffnen</a>',
  ].join('\n\n'));
  assert.deepEqual(job_ids, ['1', '2']);
  const late = formatInstant({ jobs: [fresh({ signal_hours: 30, apply_by_passed: true })] }).text;
  assert.ok(late.includes('Signal vor 30 h · 24 h zum Bewerben schon vorbei'));
  assert.ok(!late.includes('20.12. 11:49'), 'no deadline in the past');
  // Publication day from the agent search's list: marked as approximate.
  assert.ok(formatInstant({ jobs: [fresh({ signal_hours: 13, signal_basis: 'agent_day' })] }).text
    .includes('Signal vor ca. 13 h (veröffentlicht laut Agentensuche, nur der Tag) · bewerben bis 20.12. 11:49'));
});

test('instant report: one message; only the jobs in it count as reported', () => {
  const jobs = Array.from({ length: 30 }, (_, i) => fresh({ job_id: String(i), title: `Automation Engineer ${i}`, reason: 'x'.repeat(300) }));
  const { text, job_ids } = formatInstant({ jobs });
  assert.ok(text.length <= 4096);
  assert.ok(job_ids.length > 1 && job_ids.length < 30);
  assert.deepEqual(job_ids, jobs.slice(0, job_ids.length).map((j) => j.job_id));
  assert.equal(text.match(/<b>\d+\. /g).length, job_ids.length);
  assert.ok(text.includes(`${job_ids.length} neue Treffer (${30 - job_ids.length} weitere folgen mit der nächsten Meldung)`));
});

test('digest and instant report link the cover letter draft, only where there is one', () => {
  const job = { job_id: '7', title: 'AI Engineer', url: 'https://example.com/7', result: 'treffer', signal_hours: 1, apply_by: '24.12. 09:00' };
  const link = '<a href="http://127.0.0.1:5678/webhook/stellen/entwurf?job=7">Entwurf fürs Anschreiben</a>';
  for (const has_draft of [true, false]) {
    assert.equal(formatInstant({ jobs: [{ ...job, has_draft }] }).text.includes(link), has_draft);
    assert.equal(formatDigest({ dateLabel: '23.12.2026', jobs: [{ ...job, has_draft }] })[0].includes(link), has_draft);
  }
});
