// Code node "Check Sonnet answer". Mode: Run Once for Each Item.
//
// Input:  the response of "Call Sonnet" (HTTP Request with "On Error: Continue").
// Reads:  the matching item of "Build Sonnet request" (paired item) and "ECB rates"
//         (the daily exchange rates; a failed download only means no conversion).
// Output: { job, attempts, decision, next_step, record }. After Sonnet the
//         decision is always "final" or "retry_later".
import { parseEcbRates } from '../lib/fx.js';
import { checkStepItem } from '../lib/scoring-flow.js';

export function run() {
  const ecb = $('ECB rates').first().json;
  const config = {
    criteria: $('Criteria config').first().json.data,
    models: $('Models config').first().json.data,
    rates: parseEcbRates(ecb.error ? '' : ecb.data),
  };
  return { json: checkStepItem($('Build Sonnet request').item.json, $input.item.json, config) };
}
