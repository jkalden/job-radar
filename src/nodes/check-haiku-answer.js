// Code node "Check Haiku answer". Mode: Run Once for Each Item.
//
// Input:  the response of "Call Haiku" (HTTP Request with "On Error: Continue",
//         so a failed call arrives as an item with an `error` field).
// Reads:  the matching item of "Build Haiku request" (paired item).
// Output: { job, attempts, decision, next_step, record }.
import { checkStepItem } from '../lib/scoring-flow.js';

export function run() {
  const config = { criteria: $('Criteria config').first().json.data, models: $('Models config').first().json.data };
  return { json: checkStepItem($('Build Haiku request').item.json, $input.item.json, config) };
}
