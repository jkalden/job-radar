// Code node "Build draft page". Mode: Run Once for All Items.
//
// Input:  the row of "Draft" (db/queries/draft-page.sql; "Always Output Data"
//         on, so an unknown posting still gives one empty item).
// Reads:  "Sender" (config/application/sender.json; missing file: placeholders).
// Output: one item { html } for "Respond".
import { renderDraftPage } from '../lib/draft-page.js';

export function run() {
  return [{ json: { html: renderDraftPage($input.first().json, $('Sender').first().json.data) } }];
}
