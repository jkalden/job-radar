// Code node "Check Sonnet answer". Mode: Run Once for Each Item.
//
// Input:  the response of "Call Sonnet" (HTTP Request with "On Error: Continue").
// Reads:  the matching item of "Build Sonnet request" (paired item).
// Output: { job, attempts, decision, next_step, record }. After Sonnet the
//         decision is always "final" or "retry_later".
import { checkStepItem } from '../lib/scoring-flow.js';

export function run() {
  const config = { criteria: $('Criteria config').first().json.data, models: $('Models config').first().json.data };
  return { json: checkStepItem($('Build Sonnet request').item.json, $input.item.json, config) };
}
