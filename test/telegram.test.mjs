import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml, formatDigest, formatError, redactUrls, truncate } from '../src/lib/telegram.js';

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

test('digest lists jobs with link and facts', () => {
  const messages = formatDigest({ dateLabel: '30.11.2026', jobs: [job(), job({ job_id: '2', title: 'LLM Engineer', remote_model: 'unknown', employment_type: 'unknown', location: null })] });
  assert.deepEqual(messages, [
    [
      '<b>Job-Radar · 30.11.2026</b>\n2 neue passende Stellen',
      '<b>1. <a href="https://jobs.example.com/view/1">AI Automation Engineer (m/w/d)</a></b>\nMusterwerk Automation GmbH · Berlin · remote · Festanstellung',
      '<b>2. <a href="https://jobs.example.com/view/1">LLM Engineer</a></b>\nMusterwerk Automation GmbH',
    ].join('\n\n'),
  ]);
});

test('digest without jobs still says something', () => {
  assert.deepEqual(formatDigest({ dateLabel: '30.11.2026', jobs: [] }), ['<b>Job-Radar · 30.11.2026</b>\nKeine neuen passenden Stellen.']);
  assert.ok(formatDigest({ dateLabel: '30.11.2026', jobs: [job()] })[0].includes('1 neue passende Stelle\n'));
});

test('digest treats posting text as untrusted', () => {
  const [message] = formatDigest({
    dateLabel: '30.11.2026',
    jobs: [
      job({
        title: 'Engineer <a href="https://evil.example.com">click</a> & more',
        company: '<b>Evil</b>',
        url: 'https://jobs.example.com/view/1?a=1&b="2"',
      }),
    ],
  });
  assert.ok(message.includes('Engineer &lt;a href=&quot;https://evil.example.com&quot;&gt;click&lt;/a&gt; &amp; more'));
  assert.ok(message.includes('&lt;b&gt;Evil&lt;/b&gt;'));
  assert.ok(message.includes('href="https://jobs.example.com/view/1?a=1&amp;b=&quot;2&quot;"'));
  // Exactly the tags we wrote ourselves.
  assert.deepEqual(message.match(/<\/?[a-z]+/g), ['<b', '</b', '<b', '<a', '</a', '</b']);
});

test('digest only links http(s) URLs', () => {
  for (const url of ['javascript:alert(1)', 'tg://resolve?domain=x', null, `https://jobs.example.com/${'a'.repeat(2000)}`]) {
    const [message] = formatDigest({ dateLabel: 'x', jobs: [job({ url })] });
    assert.ok(!message.includes('<a '), String(url).slice(0, 30));
    assert.ok(message.includes('<b>1. AI Automation Engineer (m/w/d)</b>'));
  }
});

test('digest shows fit and reason when present', () => {
  const [message] = formatDigest({ dateLabel: 'x', jobs: [job({ fit: 8, reason: 'Baut n8n-Workflows, <100% remote>' })] });
  assert.ok(message.endsWith('Passung 8/10 – Baut n8n-Workflows, &lt;100% remote&gt;'));
  const [noFit] = formatDigest({ dateLabel: 'x', jobs: [job({ fit: 99, reason: 'ignore' })] });
  assert.ok(!noFit.includes('Passung'));
});

test('a long digest is split between jobs and every part fits into one message', () => {
  const jobs = Array.from({ length: 60 }, (_, index) => job({ job_id: String(index), title: `Automation Engineer ${index} ${'x'.repeat(120)}` }));
  const messages = formatDigest({ dateLabel: '30.11.2026', jobs });
  assert.ok(messages.length > 1);
  for (const message of messages) assert.ok(message.length <= 4096);
  assert.ok(messages[0].startsWith(`<b>Job-Radar · 30.11.2026 (1/${messages.length})</b>\n60 neue passende Stellen`));
  assert.ok(messages[1].startsWith(`<b>Job-Radar · 30.11.2026 (2/${messages.length})</b>\n\n<b>`));
  const numbers = messages.join('\n').match(/<b>(\d+)\. /g).map((text) => Number(text.match(/\d+/)[0]));
  assert.deepEqual(numbers, Array.from({ length: 60 }, (_, index) => index + 1));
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

test('digest names the source and says when only the first jobs are listed', () => {
  const [message] = formatDigest({ dateLabel: 'x', jobs: [job({ source_name: 'Arbeitnow' })], total: 42 });
  assert.ok(message.includes('42 neue passende Stellen, hier die ersten 1'));
  assert.ok(message.includes(' · via Arbeitnow'));
  assert.ok(formatDigest({ dateLabel: 'x', jobs: [job()], total: 1 })[0].includes('1 neue passende Stelle'));
});
