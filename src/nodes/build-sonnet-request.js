// Code node "Build Sonnet request". Mode: Run Once for Each Item.
//
// Input:  items of the IF node "Needs Sonnet?" (true branch). Those are rows
//         of "Save Haiku attempt", so the data comes from the paired item of
//         "Check Haiku answer".
// Output: { job, attempts, step, request_body } for "Call Sonnet".
import { buildStepItem } from '../lib/scoring-flow.js';

export function run() {
  const config = { criteria: $('Criteria config').first().json.data, models: $('Models config').first().json.data };
  return { json: buildStepItem($('Check Haiku answer').item.json, 'sonnet', config) };
}
