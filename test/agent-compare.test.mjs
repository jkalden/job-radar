import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createScopeFilter } from '../src/lib/scope.js';
import { compareWithAgent, explainMiss, formatReport, parseAgentList } from '../scripts/lib/agent-compare.mjs';

// Invented companies and links only.
const scope = JSON.parse(readFileSync(new URL('../config/scope.json', import.meta.url), 'utf8'));
const inScope = createScopeFilter(scope);

const jobs = [
  { job_id: 1, title: 'AI Automation Engineer (m/w/d)', company: 'Musterwerk Automation GmbH', urls: ['https://www.arbeitnow.com/jobs/companies/musterwerk/ai-automation-engineer-1'], sources: ['arbeitnow'], outcome: 'rules_passed', rule_reasons: [] },
  { job_id: 2, title: 'LLM Engineer', company: 'Beispiel Labs', urls: ['https://jobicy.com/jobs/2-llm-engineer'], sources: ['jobicy'], outcome: 'rules_rejected', rule_reasons: [{ rule: 'location', detail: 'usa' }] },
  { job_id: 3, title: 'n8n Workflow Developer', company: 'Fiktiv AG', urls: ['https://himalayas.app/companies/fiktiv/jobs/n8n-workflow-developer?utm_source=api'], sources: ['himalayas'], outcome: null, rule_reasons: null },
];

test('reads a CSV list with German headers', () => {
  const list = parseAgentList('titel;firma;ort;url;quelle\nAI Automation Engineer;Musterwerk Automation GmbH;Berlin;https://example.com/a;Karriereseite\n');
  assert.deepEqual(list, [{ title: 'AI Automation Engineer', company: 'Musterwerk Automation GmbH', location: 'Berlin', source: 'Karriereseite', url: 'https://example.com/a' }]);
});

test('reads a CSV inside a code block, with quotes and commas', () => {
  const list = parseAgentList('Hier die Liste:\n```csv\ntitle,company,link\n"Engineer, AI",Beispiel Labs,https://example.com/b\n```\n');
  assert.equal(list[0].title, 'Engineer, AI');
  assert.equal(list[0].url, 'https://example.com/b');
});

test('reads a Markdown table with links', () => {
  const md = [
    '| Titel | Firma | Link |',
    '|---|---|---|',
    '| **LLM Engineer** | Beispiel Labs | [Anzeige](https://jobicy.com/jobs/2-llm-engineer) |',
  ].join('\n');
  assert.deepEqual(parseAgentList(md), [{ title: 'LLM Engineer', company: 'Beispiel Labs', location: '', source: '', url: 'https://jobicy.com/jobs/2-llm-engineer' }]);
});

test('plain text: one entry per link', () => {
  const list = parseAgentList('Gefunden: https://example.com/x, und https://example.com/y. Nochmal https://example.com/x');
  assert.deepEqual(list.map((e) => e.url), ['https://example.com/x', 'https://example.com/y']);
});

test('matches by link (tracking parameters ignored) and by company + title', () => {
  const entries = [
    { title: '', company: '', url: 'https://himalayas.app/companies/fiktiv/jobs/n8n-workflow-developer' },
    { title: 'AI Automation Engineer', company: 'Musterwerk Automation', url: 'https://www.linkedin.com/jobs/view/123' },
    { title: 'LLM Engineer (Remote)', company: 'Beispiel Labs Inc.', url: 'https://beispiel-labs.example/careers/llm' },
  ];
  const result = compareWithAgent(entries, jobs, inScope);
  assert.deepEqual(result.rows.map((r) => [r.status, r.how, r.job?.job_id]), [
    ['pending', 'url', 3],
    ['shown', 'company+title', 1],
    ['rejected', 'company+title', 2],
  ]);
  assert.match(result.rows[2].detail, /location: usa/);
  assert.deepEqual([result.total, result.known, result.shown, result.rejected, result.pending, result.missing], [3, 3, 1, 1, 1, 0]);
});

test('a different job at the same company is not a match', () => {
  const result = compareWithAgent([{ title: 'Office Manager', company: 'Musterwerk Automation GmbH', url: 'https://example.com/o' }], jobs, inScope);
  assert.equal(result.rows[0].status, 'missing');
});

test('explains why a job is missing', () => {
  assert.equal(explainMiss({ title: 'AI Engineer', url: 'https://de.linkedin.com/jobs/view/1' }, inScope).reason, 'mail_only');
  assert.equal(explainMiss({ title: 'AI Engineer', url: 'https://www.stepstone.de/stellenangebote--x' }, inScope).reason, 'mail_only');
  assert.equal(explainMiss({ title: 'Office Manager', url: 'https://www.arbeitnow.com/jobs/x' }, inScope).reason, 'scope');
  assert.equal(explainMiss({ title: 'AI Engineer', url: 'https://jobicy.com/jobs/9' }, inScope).reason, 'not_fetched');
  assert.equal(explainMiss({ title: 'AI Engineer', url: 'https://careers.example.com/1' }, inScope).reason, 'other_source');
});

test('report lists the counts and the missing jobs first', () => {
  const result = compareWithAgent([
    { title: 'AI Engineer', company: 'Nirgends GmbH', url: 'https://de.linkedin.com/jobs/view/1' },
    { title: 'AI Automation Engineer', company: 'Musterwerk Automation', url: 'https://x.example/1' },
  ], jobs, inScope);
  const report = formatReport(result, { listName: 'test.md', date: '2026-12-03' });
  assert.match(report, /\| Radar kennt die Stelle \| 1 \| 50 % \|/);
  assert.match(report, /davon nur per Mail-Alert erreichbar \| 1 \|/);
  assert.ok(report.indexOf('| fehlt |') < report.indexOf('| gefunden |'));
});
