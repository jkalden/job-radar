// Code node "Search requests". Mode: Run Once for All Items.
//
// Needs:  a node named "Scope config" (config/scope.json under `data`).
// Output: one item per search: { q, country }.
import { himalayasRequests } from '../lib/himalayas-search.js';

export function run() {
  return himalayasRequests($('Scope config').first().json.data).map((request) => ({ json: request }));
}
