// Code node "Build Haiku request". Mode: Run Once for Each Item.
//
// Input:  one row of db/queries/jobs-to-score.sql.
// Needs:  nodes "Criteria config" and "Models config".
// Output: { job, attempts, step, request_body }. The HTTP Request node
//         "Call Haiku" sends request_body as its JSON body.
import { buildStepItem } from '../lib/scoring-flow.js';

export function run() {
  const config = { criteria: $('Criteria config').first().json, models: $('Models config').first().json };
  return { json: buildStepItem($input.item.json, 'haiku', config) };
}
