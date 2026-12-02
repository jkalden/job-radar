// Code node "Prepare embeddings". Mode: Run Once for All Items.
//
// Input:  one item per job without a search entry (db/queries/jobs-to-embed.sql).
// Output: one item per embedder request: { rows, texts }.
import { prepareEmbeddingBatches } from '../lib/embedding.js';

export function run() {
  const jobs = $input.all().map((item) => item.json);
  return prepareEmbeddingBatches(jobs).map((batch) => ({ json: batch }));
}
