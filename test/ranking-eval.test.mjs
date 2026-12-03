import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseline, checkRanking, precisionAtK, reciprocalRankFusion } from '../scripts/lib/ranking-eval.mjs';

const labels = new Map([[1, true], [2, false], [3, true], [4, false], [5, false]]);

test('precision@k counts positives among the first k', () => {
  assert.equal(precisionAtK([1, 3, 2, 4, 5], labels, 2), 1);
  assert.equal(precisionAtK([2, 1, 4, 3, 5], labels, 2), 0.5);
  assert.equal(precisionAtK([2, 4, 5, 1, 3], labels, 5), 0.4);
  assert.throws(() => precisionAtK([1, 2], labels, 3), /needs at least 3/);
  assert.throws(() => precisionAtK([9, 1], labels, 1), /not labeled/);
  assert.equal(baseline(labels), 0.4);
});

test('a ranking must cover exactly the labeled jobs', () => {
  checkRanking([5, 4, 3, 2, 1], labels);
  assert.throws(() => checkRanking([1, 2, 3, 4], labels), /missing 5/);
  assert.throws(() => checkRanking([1, 2, 3, 4, 5, 6], labels), /extra 6/);
  assert.throws(() => checkRanking([1, 1, 2, 3, 4, 5], labels), /twice/);
});

test('reciprocal rank fusion rewards agreement and breaks ties by id', () => {
  assert.deepEqual(reciprocalRankFusion([[1, 2, 3], [2, 1, 3]]), [1, 2, 3]);
  assert.deepEqual(reciprocalRankFusion([[3, 1, 2], [3, 2, 1]]), [3, 1, 2]);
  // Appearing in only one ranking still counts.
  assert.deepEqual(reciprocalRankFusion([[1], [2]]), [1, 2]);
});
