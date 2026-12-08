// Code node "Read postings". Mode: Run Once for All Items.
//
// Input:  one page per allowed link (On Error: Continue), in the order of "Robots check".
// Needs:  "Robots check" and "Jobs to look up".
// Output: one unified job per page that is the same posting with text, for
//         "Upsert job" (it lands on the alert job through its dedupe key).
import { lookupPosting } from '../lib/posting-lookup.js';

export function run() {
  const links = $('Robots check').all().map((item) => item.json);
  const alertJobs = new Map($('Jobs to look up').all().map((item) => [item.json.job_id, item.json]));
  const out = [];
  $input.all().forEach((item, i) => {
    const link = links[i];
    const alertJob = link && alertJobs.get(link.job_id);
    if (!alertJob || item.json.error || typeof item.json.data !== 'string') return;
    const { job } = lookupPosting(item.json.data, link.url, alertJob);
    if (job) out.push({ json: job });
  });
  return out;
}
