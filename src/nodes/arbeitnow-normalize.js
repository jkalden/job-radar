// Code node "Normalize Arbeitnow". Mode: Run Once for All Items.
//
// Input:  one item per API page, as the HTTP Request node returns them.
// Needs:  a node named "Scope config" ("Extract from File", JSON) whose first
//         item holds config/scope.json under `data`.
// Output: one item per posting inside the market scope, in the unified format.
//
// This file is the only place that touches n8n's globals ($input, $). They
// are used directly, with the node name as a plain string: n8n reads the code
// before running it to decide which nodes' data the Code node needs.
// The logic lives in src/lib and is tested there.
import { collectArbeitnow } from '../lib/collect.js';

export function run() {
  const pages = $input.all().map((item) => item.json);
  const scope = $('Scope config').first().json.data;
  return collectArbeitnow(pages, scope).map((job) => ({ json: job }));
}
