import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mulberry32, parseLabelCsv, sampleIds, toLabelCsv } from '../scripts/lib/labels.mjs';

test('the sample depends only on the pool and the seed', () => {
  const pool = Array.from({ length: 100 }, (_, i) => i + 1);
  const a = sampleIds(pool, 30, 42);
  assert.equal(a.length, 30);
  assert.equal(new Set(a).size, 30);
  assert.deepEqual(sampleIds([...pool].reverse(), 30, 42), a, 'input order does not matter');
  assert.notDeepEqual(sampleIds(pool, 30, 43), a);
  assert.throws(() => sampleIds([1, 2], 3, 1), /pool of 2/);
  const r = mulberry32(1);
  assert.ok(Array.from({ length: 1000 }, r).every((x) => x >= 0 && x < 1));
});

test('label sheet round trip, with quotes, semicolons and both delimiters', () => {
  const csv = toLabelCsv([
    { job_id: 7, passt: 'ja', title: 'AI Engineer; "Automation"', company: 'Musterwerk GmbH', url: 'https://example.com/7' },
    { job_id: 9, passt: 'Nein', title: 'Data, Analytics', company: 'Beispiel AG' },
  ]);
  assert.ok(csv.startsWith('\uFEFFjob_id;passt;'));
  assert.deepEqual([...parseLabelCsv(csv)], [[7, true], [9, false]]);
  const english = 'job_id,passt,title\r\n7,ja,"Data, Analytics"\r\n9,nein,x\r\n';
  assert.deepEqual([...parseLabelCsv(english)], [[7, true], [9, false]]);
});

test('an incomplete label sheet is refused with every problem listed', () => {
  const csv = toLabelCsv([
    { job_id: 1, passt: '' },
    { job_id: 2, passt: 'vielleicht' },
    { job_id: 3, passt: 'ja' },
    { job_id: 3, passt: 'nein' },
  ]);
  assert.throws(() => parseLabelCsv(csv), (error) => {
    assert.match(error.message, /job 1\): "passt" must be ja or nein/);
    assert.match(error.message, /job 2\)/);
    assert.match(error.message, /job 3 twice/);
    return true;
  });
});
