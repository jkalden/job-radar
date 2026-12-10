// Code node "Status answer". Mode: Run Once for All Items.
//
// Input:  the row of "Save status" ({ token_ok, updated }) after a valid request, or the
//         refused check of "Check status request" (the false branch of "Valid?").
// Reads:  "Check status request" for the checked request.
// Output: one item { code, body } for "Respond status".
import { statusAnswer } from '../lib/jobs-page.js';

export function run() {
  const check = $('Check status request').first().json;
  return [{ json: statusAnswer(check, $input.first().json) }];
}
