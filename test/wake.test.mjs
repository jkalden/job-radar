import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsRestart } from '../scripts/lib/wake.mjs';

test('n8n restarts only when the computer slept since the container started', () => {
  const started = '2026-12-19T07:59:20.123456789Z';
  assert.equal(needsRestart(started, '2026-12-19T23:50:00.0000000Z'), true);
  assert.equal(needsRestart(started, '2026-12-18T23:50:00.0000000Z'), false);
  assert.equal(needsRestart(started, ''), false);
  // Same instant in local time with an offset, as PowerShell may write it.
  assert.equal(needsRestart(started, '2026-12-19T08:30:00+01:00'), false);
});
