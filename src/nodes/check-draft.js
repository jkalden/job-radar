// Code node "Check draft". Mode: Run Once for Each Item.
//
// Input:  the response of "Call draft model" (HTTP Request with "On Error: Continue").
// Reads:  the matching item of "Build draft request" (paired item), the
//         candidate's documents and the config files.
// Output: { record } for "Save draft".
import { checkDraftItem } from '../lib/draft.js';

export function run() {
  return {
    json: checkDraftItem($('Build draft request').item.json, $input.item.json, {
      documents: $('Application documents').first().json,
      criteria: $('Criteria config').first().json.data,
      models: $('Models config').first().json.data,
      skills: $('Skills config').first().json.data,
    }),
  };
}
