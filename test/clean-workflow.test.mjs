import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanWorkflow, prepareImport, PROJECT_WORKFLOW, workflowFileName } from '../scripts/lib/clean-workflow.mjs';
import { checkWorkflow } from '../scripts/lib/public-check.mjs';

// Shaped like `n8n export:workflow` output; all values invented.
const exported = {
  updatedAt: '2026-12-01T14:53:26.311Z',
  createdAt: '2026-12-01T14:53:26.311Z',
  id: 'AbCdEf123',
  name: '01 Fetch Example',
  description: null,
  active: true,
  isArchived: false,
  nodes: [
    {
      parameters: { operation: 'executeQuery', query: 'SELECT 1;' },
      type: 'n8n-nodes-base.postgres',
      typeVersion: 2.6,
      position: [0, 0],
      id: '0b4f1c7e-0000-4000-8000-000000000001',
      name: 'Start run',
      credentials: { postgres: { id: 'LocalCred42', name: 'Postgres account' } },
    },
  ],
  connections: {},
  settings: { executionOrder: 'v1', errorWorkflow: 'ErrWf99' },
  staticData: { lastId: 3 },
  meta: { instanceId: 'abc', templateCredsSetupCompleted: true },
  pinData: { 'Start run': [{ json: { secret: 'x' } }] },
  versionId: 'v1',
  shared: [{ project: { name: 'Erika Musterfrau <erika@example.com>' } }],
};

test('cleanWorkflow keeps only what is needed to rebuild the workflow', () => {
  const clean = cleanWorkflow(exported, { workflowNames: new Map([['ErrWf99', '99 Error Example']]) });
  assert.deepEqual(Object.keys(clean), ['name', 'active', 'nodes', 'connections', 'settings']);
  assert.equal(clean.active, true);
  assert.deepEqual(clean.settings, { executionOrder: 'v1', errorWorkflow: { name: '99 Error Example' } });
  assert.deepEqual(clean.nodes[0], {
    parameters: { operation: 'executeQuery', query: 'SELECT 1;' },
    type: 'n8n-nodes-base.postgres',
    typeVersion: 2.6,
    position: [0, 0],
    id: '0b4f1c7e-0000-4000-8000-000000000001',
    name: 'Start run',
    credentials: { postgres: { name: 'Postgres account' } },
  });
  assert.ok(!JSON.stringify(clean).includes('example.com'));
  assert.deepEqual(checkWorkflow('workflows/x.json', JSON.stringify(clean)), []);
  assert.ok(checkWorkflow('workflows/x.json', JSON.stringify(exported)).length > 0);
});

test('cleanWorkflow does not change its input and refuses non-workflows', () => {
  const before = JSON.stringify(exported);
  cleanWorkflow(exported, { workflowNames: new Map([['ErrWf99', '99 Error Example']]) });
  assert.equal(JSON.stringify(exported), before);
  assert.throws(() => cleanWorkflow({ name: 'x' }), /not an n8n workflow/);
  assert.throws(() => cleanWorkflow(exported), /error workflow ErrWf99 not found/);
});

test('project workflows and file names', () => {
  assert.equal(workflowFileName('01 Fetch Arbeitnow'), '01-fetch-arbeitnow.json');
  assert.equal(workflowFileName('00 Hello Postgres'), '00-hello-postgres.json');
  assert.equal(workflowFileName('03 Bewertung für Stellen'), '03-bewertung-fur-stellen.json');
  assert.ok(PROJECT_WORKFLOW.test('01 Fetch Arbeitnow'));
  assert.ok(!PROJECT_WORKFLOW.test('My workflow'));
});

test('prepareImport resolves credentials and the error workflow by name', () => {
  const clean = cleanWorkflow(exported, { workflowNames: new Map([['ErrWf99', '99 Error Example']]) });
  const credentials = [
    { id: 'C1', name: 'Postgres account', type: 'postgres' },
    { id: 'C2', name: 'Postgres account', type: 'telegramApi' },
  ];
  const workflowIds = new Map([['99 Error Example', 'E99'], ['01 Fetch Example', 'F01']]);
  const ready = prepareImport(clean, { workflowIds, credentials });
  assert.equal(ready.id, 'F01');
  assert.deepEqual(ready.nodes[0].credentials, { postgres: { id: 'C1', name: 'Postgres account' } });
  assert.equal(ready.settings.errorWorkflow, 'E99');
  assert.deepEqual(clean.settings.errorWorkflow, { name: '99 Error Example' }, 'input unchanged');

  assert.throws(() => prepareImport(clean, { workflowIds, credentials: [] }), /needs one postgres credential named "Postgres account", found 0/);
  assert.throws(() => prepareImport(clean, { workflowIds: new Map([['01 Fetch Example', 'F01']]), credentials }), /must be imported first/);
});
