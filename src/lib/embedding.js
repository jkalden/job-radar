// Prepares jobs for the local embedder and turns its answers into rows for
// the job_search table. Pure functions, no n8n globals.
import { buildMatchText } from './requirements.js';

export const EMBEDDING_DIM = 384;
export const DEFAULT_BATCH_SIZE = 32;

/** Groups jobs into requests for the embedder: { rows, texts } per batch. */
export function prepareEmbeddingBatches(jobs, { batchSize = DEFAULT_BATCH_SIZE } = {}) {
  const rows = jobs
    .filter((job) => job && job.job_id != null)
    .map((job) => ({ job_id: Number(job.job_id), ...buildMatchText(job) }));
  const batches = [];
  for (let start = 0; start < rows.length; start += batchSize) {
    const slice = rows.slice(start, start + batchSize);
    batches.push({ rows: slice, texts: slice.map((r) => r.match_text) });
  }
  return batches;
}

/** Checks one embedder response and pairs its vectors with the batch rows. */
export function unpackEmbeddings(batch, response) {
  const vectors = response?.vectors;
  if (typeof response?.model !== 'string' || !response.model) throw new Error('embedder answer without model name');
  if (!Array.isArray(vectors) || vectors.length !== batch.rows.length) {
    throw new Error(`embedder returned ${Array.isArray(vectors) ? vectors.length : 'no'} vectors for ${batch.rows.length} texts`);
  }
  return batch.rows.map((row, i) => {
    const vector = vectors[i];
    if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIM || !vector.every(Number.isFinite)) {
      throw new Error(`job ${row.job_id}: vector is not ${EMBEDDING_DIM} finite numbers`);
    }
    return { ...row, model: response.model, embedding: `[${vector.join(',')}]` };
  });
}
