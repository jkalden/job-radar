// Code node "Build draft request". Mode: Run Once for Each Item.
//
// Input:  rows of "Drafts to write" (db/queries/drafts-to-write.sql).
// Reads:  "Application documents" and "Models config".
// Output: { job, request_body } for "Call draft model".
import { buildDraftItem } from '../lib/draft.js';

export function run() {
  return { json: buildDraftItem($input.item.json, { documents: $('Application documents').first().json, models: $('Models config').first().json.data }) };
}
