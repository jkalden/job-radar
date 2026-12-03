import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readJobicyStatuses } from '../src/lib/jobicy-status.js';

test('reads statuses from all answers', () => {
  const rows = readJobicyStatuses([
    { success: true, jobs: [{ id: 101, status: 'active' }, { id: 102, status: 'closed' }] },
    { success: true, jobs: [{ id: 103, status: 'unknown' }] },
  ]);
  assert.deepEqual(rows, [
    { id: '101', status: 'active' },
    { id: '102', status: 'closed' },
    { id: '103', status: 'unknown' },
  ]);
});

test('a broken answer fails instead of closing postings', () => {
  assert.throws(() => readJobicyStatuses([{ success: false, error: 'rate limited' }]), /not a successful response/);
  assert.throws(() => readJobicyStatuses(['<!DOCTYPE html>']), /not a successful response/);
  assert.throws(() => readJobicyStatuses([{ success: true, jobs: [{ id: 1, status: 'expired' }] }]), /unexpected entry/);
});
