// Code node "Check Haiku answer". Mode: Run Once for Each Item.
//
// Input:  the response of "Call Haiku" (HTTP Request with "On Error: Continue",
//         so a failed call arrives as an item with an `error` field).
// Reads:  the matching item of "Build Haiku request" (paired item) and "ECB rates"
//         (the daily exchange rates; a failed download only means no conversion).
// Output: { job, attempts, decision, next_step, record }.
import { parseEcbRates } from '../lib/fx.js';
import { checkStepItem } from '../lib/scoring-flow.js';

export function run() {
  const ecb = $('ECB rates').first().json;
  const config = {
    criteria: $('Criteria config').first().json.data,
    models: $('Models config').first().json.data,
    rates: parseEcbRates(ecb.error ? '' : ecb.data),
  };
  return { json: checkStepItem($('Build Haiku request').item.json, $input.item.json, config) };
}
