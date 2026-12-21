import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareFingerprints, completeSets, pgCommand, setName, setsToPrune } from '../scripts/lib/backup.mjs';

test('set names follow the UTC start and sort by time', () => {
  assert.equal(setName(new Date('2027-01-15T02:30:59Z')), '2027-01-15T0230Z');
  assert.deepEqual(completeSets(['2027-01-15T0230Z', '2027-01-14T0230Z']), ['2027-01-14T0230Z', '2027-01-15T0230Z']);
});

test('retention keeps the newest sets and never touches partial sets or loose files', () => {
  const names = [
    'radar-before-agent-pickup-20261221.dump', '2027-01-13T0230Z', '2027-01-15T0230Z',
    '2027-01-16T0230Z.partial', '2027-01-14T0230Z', 'history.bundle',
  ];
  assert.deepEqual(setsToPrune(names, 2), ['2027-01-13T0230Z']);
  assert.deepEqual(setsToPrune(names, 5), []);
  assert.throws(() => setsToPrune(names, 0), /--keep/);
  assert.throws(() => setsToPrune(names, Number('x')), /--keep/);
});

test('fingerprints match regardless of key and list order', () => {
  const a = { radar: { tables: { 'public.jobs': 5, 'public.runs': 2 }, roles: ['b', 'a'], extensions: ['vector 0.8.0'] } };
  const b = { radar: { extensions: ['vector 0.8.0'], roles: ['a', 'b'], tables: { 'public.runs': 2, 'public.jobs': 5 } } };
  assert.deepEqual(compareFingerprints(a, b), []);
});

test('fingerprint differences name the table, function or role', () => {
  const expected = { n8n: { tables: { 'public.execution_entity': 10 }, functions: ['f(integer)'] }, radar: { roles: ['app', 'ro'] } };
  const actual = { n8n: { tables: { 'public.execution_entity': 9, 'public.extra': 0 }, functions: [] }, radar: { roles: ['app'] } };
  assert.deepEqual(compareFingerprints(expected, actual), [
    'n8n > functions: expected f(integer), got ',
    'n8n > tables > public.execution_entity: expected 10, got 9',
    'n8n > tables > public.extra: expected (missing), got 0',
    'radar > roles: expected app, ro, got app',
  ]);
});

test('commands go to the Compose service unless a container is named', () => {
  assert.deepEqual(pgCommand({}, 'pg_dump'), ['compose', 'exec', '-T', 'postgres', 'sh', '-c', 'pg_dump']);
  assert.deepEqual(pgCommand({ container: 'probe' }, 'pg_dump'), ['exec', '-i', 'probe', 'sh', '-c', 'pg_dump']);
});
