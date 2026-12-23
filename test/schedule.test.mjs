import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (file) => JSON.parse(readFileSync(new URL(`../workflows/${file}`, import.meta.url), 'utf8'));
const rules = (file) => load(file).nodes
  .filter((n) => n.type === 'n8n-nodes-base.scheduleTrigger')
  .flatMap((n) => n.parameters.rule.interval);

test('the fetches and what follows them run every two hours from 7 to 21', () => {
  const minutes = {
    '01-fetch-arbeitnow.json': '0',
    '05-fetch-jobicy.json': '7', // never minute 00 (Jobicy's terms)
    '12-fetch-alert-mails.json': '12',
    '08-fetch-company-feeds.json': '14',
    '04-process-new-jobs.json': '20,46',
    '09-score-jobs.json': '30,50',
    '13-find-alert-postings.json': '40',
  };
  for (const [file, minute] of Object.entries(minutes)) {
    assert.deepEqual(rules(file), [{ field: 'cronExpression', expression: `${minute} 7-21/2 * * *` }], file);
  }
});

test('career pages and the recheck stay once a day', () => {
  assert.deepEqual(rules('10-fetch-career-pages.json'), [{ triggerAtHour: 7, triggerAtMinute: 16 }]);
  assert.deepEqual(rules('15-recheck-postings.json'), [{ triggerAtHour: 7, triggerAtMinute: 55 }]);
});

test('Arbeitnow reads 2 pages right after a round, 6 in the morning, more after a pause', () => {
  const expression = load('01-fetch-arbeitnow.json').nodes.find((n) => n.name === 'HTTP Request')
    .parameters.options.pagination.pagination.maxRequests.replace(/^=\{\{(.*)\}\}$/, '$1');
  const pages = (hours) => new Function('$', `return ${expression}`)(() => ({ first: () => ({ json: {
    hours_since_success: hours, days_since_success: hours === null ? null : Math.ceil(hours / 24),
  } }) }));
  assert.equal(pages(2), 2);
  assert.equal(pages(4), 6); // one round missed
  assert.equal(pages(10), 6); // 21:00 to 07:00
  assert.equal(pages(60), 12);
  assert.equal(pages(24 * 30), 20);
  assert.equal(pages(null), 6); // never fetched
});

test('03: the due checks get their parameter as text, n8n refuses a single boolean', () => {
  for (const name of ['Digest due', 'Instant due']) {
    const expression = load('03-morning-digest.json').nodes.find((n) => n.name === name)
      .parameters.options.queryReplacement.replace(/^=\{\{(.*)\}\}$/, '$1');
    const value = (isExecuted) => new Function('$', `return ${expression}`)(() => ({ isExecuted }));
    assert.deepEqual([value(true), value(false)], ['true', 'false'], name);
  }
});

test('09: the drafts come after the whole scoring, and missing documents do not stop it', () => {
  const { nodes, connections } = load('09-score-jobs.json');
  const node = (name) => nodes.find((n) => n.name === name);
  // n8n runs the branches of one output from top to bottom, each to its end.
  assert.deepEqual(connections['ECB rates'].main[0].map((c) => c.node), ['Jobs to score', 'Read application files']);
  assert.ok(node('Read application files').position[1] > Math.max(...nodes.filter((n) => /Haiku|Sonnet|Jobs to score/.test(n.name)).map((n) => n.position[1])));
  for (const name of ['Read application files', 'Application texts', 'Call draft model']) assert.equal(node(name).onError, 'continueRegularOutput', name);
});
