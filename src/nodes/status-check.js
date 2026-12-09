// Code node "Check status request". Mode: Run Once for All Items.
//
// Input:  the item of "Status sent" (Webhook POST /webhook/stellen/status):
//         { headers, body: { job_id, status } }.
// Output: one item { ok, job_id, status } or { ok: false, code, error } for "Valid?".
import { checkStatusRequest } from '../lib/jobs-page.js';

export function run() {
  return [{ json: checkStatusRequest($input.first().json) }];
}
