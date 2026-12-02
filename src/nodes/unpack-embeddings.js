// Code node "Unpack embeddings". Mode: Run Once for All Items.
//
// Input:  the answers of "Embed jobs", one per request, in request order.
// Reads:  the requests from "Prepare embeddings".
// Output: one item per request: { rows } ready for db/queries/save-job-search.sql.
// Fails:  when an answer has the wrong number or size of vectors.
import { unpackEmbeddings } from '../lib/embedding.js';

export function run() {
  const batches = $('Prepare embeddings').all();
  const answers = $input.all();
  if (answers.length !== batches.length) {
    throw new Error(`${answers.length} embedder answers for ${batches.length} requests`);
  }
  return answers.map((answer, i) => ({ json: { rows: unpackEmbeddings(batches[i].json, answer.json) } }));
}
