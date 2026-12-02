import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMBEDDING_DIM, prepareEmbeddingBatches, unpackEmbeddings } from '../src/lib/embedding.js';

const jobs = Array.from({ length: 5 }, (_, i) => ({
  job_id: String(i + 1),
  title: `AI Engineer ${i + 1}`,
  description: 'Requirements\n\n-\nn8n',
}));

test('prepareEmbeddingBatches builds match texts and splits into batches', () => {
  const batches = prepareEmbeddingBatches([...jobs, {}], { batchSize: 2 });
  assert.deepEqual(batches.map((b) => b.rows.length), [2, 2, 1]);
  assert.equal(batches[0].rows[0].job_id, 1);
  assert.equal(batches[0].texts[0], 'AI Engineer 1\nRequirements\nn8n');
  assert.equal(batches[0].rows[0].requirements_found, true);
  assert.deepEqual(prepareEmbeddingBatches([]), []);
});

test('unpackEmbeddings pairs vectors with rows and refuses broken answers', () => {
  const [batch] = prepareEmbeddingBatches(jobs.slice(0, 2));
  const vector = Array(EMBEDDING_DIM).fill(0.5);
  const rows = unpackEmbeddings(batch, { model: 'm@1', vectors: [vector, vector] });
  assert.equal(rows.length, 2);
  assert.equal(rows[1].model, 'm@1');
  assert.ok(rows[1].embedding.startsWith('[0.5,0.5,'));
  assert.throws(() => unpackEmbeddings(batch, { model: 'm@1', vectors: [vector] }), /1 vectors for 2 texts/);
  assert.throws(() => unpackEmbeddings(batch, { model: 'm@1', vectors: [vector, [1, 2]] }), /job 2: vector/);
  assert.throws(() => unpackEmbeddings(batch, { vectors: [vector, vector] }), /without model/);
});
