// Code node "Format error" in the error workflow. Mode: Run Once for All Items.
//
// Input:  the item of the Error Trigger node.
// Output: one item: { text } for the Telegram node.
import { formatError } from '../lib/telegram.js';

export function run() {
  return [{ json: { text: formatError($input.first().json) } }];
}
