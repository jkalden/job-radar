// Code node "Closed?". Mode: Run Once for All Items.
//
// Input:  one item per fetched posting page (full response, redirects not
//         followed), in the order of "Postings to recheck".
// Needs:  "Postings to recheck".
// Output: one item per posting that is closed: { job_id, reason }.
import { closedVerdict } from '../lib/posting-recheck.js';

export function run() {
  const postings = $('Postings to recheck').all().map((item) => item.json);
  const closed = [];
  $input.all().forEach((item, i) => {
    const posting = postings[i];
    if (!posting || item.json.error) return;
    const headers = item.json.headers ?? {};
    const verdict = closedVerdict(posting, {
      status: item.json.statusCode,
      location: headers.location ?? headers.Location ?? '',
      body: typeof item.json.body === 'string' ? item.json.body : typeof item.json.data === 'string' ? item.json.data : '',
    });
    if (verdict.closed) closed.push({ json: { job_id: posting.job_id, reason: verdict.reason } });
  });
  return closed;
}
