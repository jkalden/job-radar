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
      return { first: () => ({ json: { data: scope } }) };
    },
  });
  assert.deepEqual(requestedNodes, ['Scope config']);
  // The postings outside the scope come last, in one extra item for store_posting.
  const rejects = items.at(-1).json.scope_rejects;
  assert.deepEqual(items.slice(0, -1), collectArbeitnow([page], scope).map((job) => ({ json: job })));
  assert.equal(items.length - 1, 4);
  assert.ok(rejects.length > 0);
  assert.ok(rejects.every((r) => r.source === 'arbeitnow' && r.source_job_id && r.title && r.reason));

  // Postings arrive, none is in scope: fail loudly instead of ending silently.
  const nothingMatches = { title_keywords: ['no-such-word'], text_keywords: [], exclude_title_keywords: [] };
  await assert.rejects(
    runLikeN8n(code, { $input: { all: () => [{ json: page }] }, $: () => ({ first: () => ({ json: { data: nothingMatches } }) }) }),
    /None of 6 postings is in scope/,
  );
  // An empty page is not an error.
  const empty = await runLikeN8n(code, { $input: { all: () => [{ json: { data: [] } }] }, $: () => ({ first: () => ({ json: { data: scope } }) }) });
  assert.deepEqual(empty, []);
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
    $: fromNode({ data: criteria }),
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
  const status = { sources: [{ name: 'Arbeitnow', ok: true }], feeds: { active: 0, failed: [] }, budget: null, waiting: 0 };
  const digestNodes = (jobs) => (name) => ({
    first: () => ({ json: { digest_date: '2026-11-30', digest_date_label: '30.11.2026' } }),
    all: () => (name === 'Digest jobs' ? jobs.map((json) => ({ json })) : []),
  });
  const empty = await runLikeN8n(digestCode, { $input: { first: () => ({ json: status }) }, $: digestNodes([{}]) });
  assert.deepEqual(empty, [{ json: { text: '<b>Job-Radar · 30.11.2026</b>\nHeute keine neuen passenden Stellen. Alle Quellen liefen.\n\nQuellen ok: Arbeitnow' } }]);
  const one = await runLikeN8n(digestCode, {
    $input: { first: () => ({ json: status }) },
    $: digestNodes([{ job_id: '1', title: 'LLM Engineer', url: 'https://jobs.example.com/1', salary_stated: true, remote_share: 'full_remote', total_candidates: 1 }]),
  });
  assert.equal(one[0].json.text, '<b>Job-Radar · 30.11.2026</b>\n1 neue passende Stelle\n\n<b>1. LLM Engineer</b>\n100 % remote\n<a href="https://jobs.example.com/1">Zur Anzeige</a>\n\nQuellen ok: Arbeitnow');

  const instant = await runLikeN8n(bundle(resolve('src/nodes/format-instant.js')), {
    $input: { all: () => [{ json: { job_id: '1', title: 'LLM Engineer', result: 'treffer', signal_hours: 1, apply_by: '01.12. 09:00' } }] },
  });
  assert.deepEqual(instant, [{ json: { text: '<b>Job-Radar · Sofortmeldung</b>\n1 neuer Treffer\n\n<b>1. LLM Engineer</b>\nSignal vor 1 h · bewerben bis 01.12. 09:00', job_ids: ['1'] } }]);

  const error = await runLikeN8n(bundle(resolve('src/nodes/format-error.js')), {
    $input: { first: () => ({ json: { workflow: { name: 'Fetch Arbeitnow' }, execution: { id: 5, lastNodeExecuted: 'HTTP Request', error: { message: 'boom' } } } }) },
  });
  assert.deepEqual(error, [{ json: { text: '<b>⚠️ Job-Radar: Fehler</b>\nWorkflow: Fetch Arbeitnow\nNode: HTTP Request\nMeldung: boom\nAusführung: 5' } }]);
});

test('built scoring nodes (Run Once for Each Item) work with paired items', async () => {
  const criteria = readJson('../config/criteria.example.json');
  const models = readJson('../config/models.json');
  const configNodes = { 'Criteria config': { data: criteria }, 'Models config': { data: models }, 'ECB rates': { data: '<Cube currency="USD" rate="1.08"/>' } };
  const node = (pairedItems) => (name) => ({
    first: () => ({ json: configNodes[name] }),
    get item() {
      if (!(name in pairedItems)) throw new Error(`unexpected node reference: ${name}`);
      return { json: pairedItems[name] };
    },
  });
  const job = { job_id: '7', title: 'AI Automation Engineer', company: 'Musterwerk', description: 'n8n und Claude.', previous_api_errors: 0 };

  const haikuRequest = (await runLikeN8n(bundle(resolve('src/nodes/build-haiku-request.js')), { $input: { item: { json: job } }, $: node({}) })).json;
  assert.equal(haikuRequest.step, 'haiku');
  assert.equal(haikuRequest.request_body.model, 'claude-haiku-5-5');

  const broken = { type: 'message', model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'not json' }], stop_reason: 'end_turn', usage: { input_tokens: 900, output_tokens: 100 } };
  const haikuChecked = (
    await runLikeN8n(bundle(resolve('src/nodes/check-haiku-answer.js')), {
      $input: { item: { json: broken } },
      $: node({ 'Build Haiku request': haikuRequest }),
    })
  ).json;
  assert.equal(haikuChecked.decision, 'next_step');
  assert.equal(haikuChecked.record.attempt.status, 'invalid');

  // The IF node passes on the rows of "Save Haiku attempt"; the data comes from the paired item.
  const sonnetRequest = (
    await runLikeN8n(bundle(resolve('src/nodes/build-sonnet-request.js')), {
      $input: { item: { json: { job_id: '7', decision: 'next_step', final_saved: false } } },
      $: node({ 'Check Haiku answer': haikuChecked }),
    })
  ).json;
  assert.equal(sonnetRequest.request_body.model, 'claude-sonnet-5-5');
  assert.equal(sonnetRequest.attempts.length, 1);

  const answer = {
    fit: 8,
    remote_share: 'full_remote',
    work_focus: 'building',
    salary_at_least_50k_eur: 'unknown',
    key_requirements: ['n8n'],
    skill_tags: ['n8n'],
    reason: 'Passt.',
    confidence: 'high',
    injection_suspected: false,
    remote_evidence: '100 % remote',
    client_contact: 'none',
    training_share: 'none',
    years_experience: '',
    salary_min: 0,
    salary_max: 0,
    salary_currency: '',
    salary_period: 'unknown',
    weekly_hours: 0,
    office_duty: 'none',
    residence: 'germany_possible',
    start: 'not_stated',
    start_month: '',
    application_deadline: '',
    schedule: 'full_time',
    contract: 'permanent',
    open_points: ['Gehalt unbekannt'],
    company_summary: 'Entwickelt Software für Arztpraxen.',
    proof: '',
    gap: '',
  };
  const sonnetChecked = (
    await runLikeN8n(bundle(resolve('src/nodes/check-sonnet-answer.js')), {
      $input: { item: { json: { ...broken, model: 'claude-sonnet-5-5', content: [{ type: 'text', text: JSON.stringify(answer) }] } } },
      $: node({ 'Build Sonnet request': sonnetRequest }),
    })
  ).json;
  assert.equal(sonnetChecked.decision, 'final');
  assert.deepEqual(sonnetChecked.record.final.evaluation, answer);
  assert.equal(sonnetChecked.record.final.model, 'claude-sonnet-5-5');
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

test('built code is plain ASCII and still means the same', () => {
  for (const name of ['arbeitnow-normalize', 'apply-rules', 'format-digest', 'format-error', 'build-haiku-request']) {
    const code = bundle(resolve(`src/nodes/${name}.js`));
    assert.ok(!/[^\x00-\x7f]/.test(code), `${name} contains non-ASCII characters`);
  }
  const source = "export function run() {\n  // Grüße\n  return ['Müller – ß €'.replace(/ü/g, 'ue'), `ö${'ä'}`, /[’]/.test('’')];\n}\n";
  const code = bundle(resolve('/virtual/nodes/demo.js'), { root: resolve('/virtual'), read: () => source });
  assert.ok(!/[^\x00-\x7f]/.test(code));
  assert.deepEqual(new Function(code)(), ['Mueller – ß €', 'öä', true]);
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

test('built recheck node runs inside the sandbox (no URL) and keeps a redirect to the same posting open', async () => {
  const postings = [
    { job_id: '1', url: 'https://karriere.example.com/jobs/ai-engineer-w-m-d' },
    { job_id: '2', url: 'https://example.com/o/automation-manager' },
    { job_id: '3', url: 'https://musterwerk.jobs.personio.de/job/1000001' },
  ];
  const closed = await runLikeN8n(bundle(resolve('src/nodes/recheck-verdict.js')), {
    $input: { all: () => [
      { json: { statusCode: 301, headers: { location: 'https://karriere.example.com/jobs/ai-engineer-w-m-d/' } } },
      { json: { statusCode: 301, headers: { location: 'https://www.example.com/o/automation-manager' } } },
      { json: { statusCode: 302, headers: { location: 'https://musterwerk.jobs.personio.de/' } } },
    ] },
    $: () => ({ all: () => postings.map((json) => ({ json })) }),
  });
  assert.deepEqual(closed, [{ json: { job_id: '3', reason: 'Weiterleitung auf eine andere Seite' } }]);
});

test('built draft nodes run inside the sandbox', async () => {
  const text = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const documents = (await runLikeN8n(bundle(resolve('src/nodes/draft-documents.js')), {
    $input: { all: () => ['cv.txt', 'letter-1.txt'].map((fileName) => ({ json: { fileName, data: text(`../config/application.example/${fileName}`) } })) },
  }))[0].json;
  const nodes = {
    'Application documents': documents,
    'Models config': { data: readJson('../config/models.json') },
    'Criteria config': { data: readJson('../config/criteria.example.json') },
    'Skills config': { data: readJson('../config/skills.json') },
    Sender: { data: readJson('../config/application.example/sender.json') },
  };
  const $ = (name) => ({ first: () => ({ json: nodes[name] }), item: { json: nodes[name] } });
  const job = { job_id: '7', title: 'AI Engineer', company: 'Musterwerk', description: 'Wir suchen dich für n8n und Python.' };
  nodes['Build draft request'] = (await runLikeN8n(bundle(resolve('src/nodes/build-draft-request.js')), { $input: { item: { json: job } }, $ })).json;
  assert.equal(nodes['Build draft request'].request_body.model, 'claude-sonnet-5-6');
  const sentences = [{ text: 'Ich arbeite mit n8n und Python.', about_candidate: true, evidence: ['Python, SQL, n8n'] }];
  const answer = { injection_suspected: false, opening_task: job.title, missing_requirements: [], contact_name: '', paragraphs: [{ sentences }], why_this_job: sentences };
  const { record } = (await runLikeN8n(bundle(resolve('src/nodes/check-draft.js')), {
    $input: { item: { json: { type: 'message', model: 'claude-sonnet-5-6', content: [{ type: 'text', text: JSON.stringify(answer) }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 } } } }, $,
  })).json;
  assert.deepEqual([record.status, record.draft.paragraphs[0][0].notes], ['ready', []]);
  const page = await runLikeN8n(bundle(resolve('src/nodes/draft-page.js')), { $input: { first: () => ({ json: { ...job, draft_status: 'ready', draft: record.draft } }) }, $ });
  assert.match(page[0].json.html, /Ich arbeite mit n8n und Python/);
});
