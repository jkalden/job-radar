import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { bundle } from '../scripts/lib/bundle.mjs';
import { collectArbeitnow } from '../src/lib/collect.js';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const page = readJson('./fixtures/arbeitnow-page.json');
const scope = readJson('../config/scope.json');

/**
 * Runs built code the way n8n does: as the body of an async function, in a
 * context that only has what n8n's task runner provides (getNativeVariables
 * in js-task-runner.ts). Notably there is no URL and no URLSearchParams.
 */
async function runLikeN8n(code, n8nGlobals) {
  const context = vm.createContext({
    Buffer,
    setTimeout,
    setInterval,
    setImmediate,
    clearTimeout,
    clearInterval,
    clearImmediate,
    btoa,
    atob,
    TextDecoder,
    TextEncoder,
    FormData,
    console,
    ...n8nGlobals,
  });
  const result = await vm.runInContext(`(async function () {\n${code}\n})()`, context);
  return JSON.parse(JSON.stringify(result)); // objects from another context: compare as plain data
}

test('built Arbeitnow node gives the same result as the library, inside an n8n-like sandbox', async () => {
  const code = bundle(resolve('src/nodes/arbeitnow-normalize.js'));
  const requestedNodes = [];
  const items = await runLikeN8n(code, {
    $input: { all: () => [{ json: page }] },
    $: (nodeName) => {
      requestedNodes.push(nodeName);
      return { first: () => ({ json: scope }) };
    },
  });
  assert.deepEqual(requestedNodes, ['Scope config']);
  assert.deepEqual(items, collectArbeitnow([page], scope).map((job) => ({ json: job })));
  assert.equal(items.length, 4);
});

test('built rules, digest and error nodes run inside the sandbox', async () => {
  const criteria = readJson('../config/criteria.example.json');
  const fromNode = (data) => () => ({ first: () => ({ json: data }) });

  const rules = await runLikeN8n(bundle(resolve('src/nodes/apply-rules.js')), {
    $input: {
      all: () => [
        { json: { job_id: '1', title: 'AI Automation Engineer', remote_model: 'remote', employment_type: 'permanent' } },
        { json: { job_id: '2', title: 'KI-Trainer', remote_model: 'onsite', employment_type: 'permanent' } },
        { json: {} }, // the empty item of "Always Output Data"
      ],
    },
    $: fromNode(criteria),
  });
  assert.deepEqual(rules, [
    { json: { job_id: '1', outcome: 'rules_passed', rule_reasons: [] } },
    {
      json: {
        job_id: '2',
        outcome: 'rules_rejected',
        rule_reasons: [
          { rule: 'remote_model', detail: 'onsite' },
          { rule: 'title_keyword', detail: 'trainer*' },
        ],
      },
    },
  ]);

  const digestCode = bundle(resolve('src/nodes/format-digest.js'));
  const due = fromNode({ digest_date: '2026-11-30', digest_date_label: '30.11.2026', due: true });
  const empty = await runLikeN8n(digestCode, { $input: { all: () => [{ json: {} }] }, $: due });
  assert.deepEqual(empty, [{ json: { text: '<b>Job-Radar · 30.11.2026</b>\nKeine neuen passenden Stellen.' } }]);
  const one = await runLikeN8n(digestCode, {
    $input: { all: () => [{ json: { job_id: '1', title: 'LLM Engineer', url: 'https://jobs.example.com/1' } }] },
    $: due,
  });
  assert.equal(one[0].json.text, '<b>Job-Radar · 30.11.2026</b>\n1 neue passende Stelle\n\n<b>1. <a href="https://jobs.example.com/1">LLM Engineer</a></b>');

  const error = await runLikeN8n(bundle(resolve('src/nodes/format-error.js')), {
    $input: { first: () => ({ json: { workflow: { name: 'Fetch Arbeitnow' }, execution: { id: 5, lastNodeExecuted: 'HTTP Request', error: { message: 'boom' } } } }) },
  });
  assert.deepEqual(error, [{ json: { text: '<b>⚠️ Job-Radar: Fehler</b>\nWorkflow: Fetch Arbeitnow\nNode: HTTP Request\nMeldung: boom\nAusführung: 5' } }]);
});

test('bundle orders modules by dependency and rewrites imports', () => {
  const files = {
    [resolve('/virtual/nodes/demo.js')]: "import { double as twice } from '../lib/math.js';\nexport function run() {\n  return twice(21);\n}\n",
    [resolve('/virtual/lib/math.js')]: "import { one } from './one.js';\nconst hidden = 2;\nexport const double = (n) => n * hidden * one;\n",
    [resolve('/virtual/lib/one.js')]: 'export const one = 1;\n',
  };
  const code = bundle(resolve('/virtual/nodes/demo.js'), { root: resolve('/virtual'), read: (file) => files[file] });
  assert.ok(code.indexOf('// ---- lib/one.js') < code.indexOf('// ---- lib/math.js'));
  assert.ok(code.indexOf('// ---- lib/math.js') < code.indexOf('// ---- nodes/demo.js'));
  assert.ok(!/^\s*(import|export)\b/m.test(code));
  assert.equal(new Function(code)(), 42);
});

test('bundle refuses what it cannot handle', () => {
  const read = (source) => () => source;
  const entry = resolve('/virtual/nodes/demo.js');
  assert.throws(() => bundle(entry, { read: read("import fs from 'node:fs';\nexport function run() {}\n") }), /unsupported import\/export/);
  assert.throws(() => bundle(entry, { read: read("import { x } from 'some-package';\nexport function run() {}\n") }), /only relative imports/);
  assert.throws(() => bundle(entry, { read: read('export default function () {}\n') }), /unsupported import\/export/);
  assert.throws(() => bundle(entry, { read: read('export function main() {}\n') }), /must export a function "run"/);
  assert.throws(() => bundle(entry, { read: read("import { run as again } from './demo.js';\nexport function run() {}\n") }), /Circular import/);
});
