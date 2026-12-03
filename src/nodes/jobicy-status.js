// Code node "Read statuses". Mode: Run Once for All Items.
//
// Input:  one item per answer of the Jobicy status endpoint.
// Output: one item { statuses: [{ id, status }] } for "Save statuses".
// Fails:  on an answer that is not a successful status response.
import { readJobicyStatuses } from '../lib/jobicy-status.js';

export function run() {
  const statuses = readJobicyStatuses($input.all().map((item) => item.json));
  return [{ json: { statuses } }];
}
