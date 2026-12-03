// Code node "Format report". Mode: Run Once for All Items.
//
// Input:  one item, the row of db/queries/weekly-report.sql.
// Output: one item { text } for Telegram.
import { formatWeeklyReport } from '../lib/market-report.js';

export function run() {
  return [{ json: { text: formatWeeklyReport($input.first().json) } }];
}
