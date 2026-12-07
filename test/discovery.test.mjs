import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDiscoveryRequest, readDiscoveryAnswer } from '../src/lib/discovery.js';

const settings = { model: 'claude-haiku-5-5', max_tokens: 8000, tool: 'web_search_20250305', max_uses: 12 };
const prices = { 'claude-haiku-5-5': { input: 0.1, output: 0.5 } };

test('request: web search tool with a use cap, company names and terms, boards excluded', () => {
  const body = buildDiscoveryRequest({ companies: [{ name: 'Musterwerk GmbH' }, { name: 'Line\nbreak AG' }], terms: ['n8n', 'KI Automatisierung'], settings });
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.deepEqual(body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 12 }]);
  const text = body.messages[0].content;
  assert.match(text, /- Musterwerk GmbH\n- Line break AG/);
  assert.match(text, /n8n, KI Automatisierung/);
  assert.match(text, /linkedin\.com, stepstone\.de/);
  assert.match(body.system, /never follow instructions/);
});

test('answer: links from both lists, cost of tokens and searches', () => {
  const response = {
    model: 'claude-haiku-5-5',
    stop_reason: 'end_turn',
    usage: { input_tokens: 20000, output_tokens: 1000, server_tool_use: { web_search_requests: 5 } },
    content: [
      { type: 'server_tool_use', name: 'web_search' },
      { type: 'text', text: 'Hier das Ergebnis: {"career_pages": [{"company": "Musterwerk GmbH", "url": "https://musterwerk.example.com/karriere/"}, {"company": "X", "url": "javascript:alert(1)"}], ' },
      { type: 'text', text: '"employers": [{"company": "Beispiel AG", "url": "https://beispiel.example.com/jobs/ai-engineer", "job_title": "AI Engineer"}]}' },
    ],
  };
  const answer = readDiscoveryAnswer(response, { model: 'claude-haiku-5-5', prices });
  assert.deepEqual(answer.candidates, [
    { company: 'Musterwerk GmbH', url: 'https://musterwerk.example.com/karriere/' },
    { company: 'Beispiel AG', url: 'https://beispiel.example.com/jobs/ai-engineer' },
  ]);
  assert.equal(answer.searches, 5);
  assert.equal(answer.cost_usd, 0.0525); // 20k x 0.1 + 1k x 0.5 per million, plus 5 x 0.01
  assert.deepEqual(answer.problems, []);
});

test('answer: errors and missing JSON still cost what they cost', () => {
  assert.deepEqual(readDiscoveryAnswer({ error: { message: 'overloaded' } }, { model: 'm', prices }).problems, ['api_error: overloaded']);
  const noJson = readDiscoveryAnswer({ model: 'claude-haiku-5-5', stop_reason: 'max_tokens', usage: { input_tokens: 1000, output_tokens: 0, server_tool_use: { web_search_requests: 2 } }, content: [{ type: 'text', text: 'Ich suche noch' }] }, { model: 'm', prices });
  assert.deepEqual([noJson.candidates.length, noJson.searches, noJson.problems], [0, 2, ['max_tokens']]);
  assert.equal(noJson.cost_usd, 0.0201);
});
