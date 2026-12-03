// Code node "Tag skills". Mode: Run Once for All Items.
//
// Input:  one item per job whose skills are missing or stale (db/queries/jobs-to-tag.sql).
// Needs:  a node named "Skills config" (config/skills.json under `data`).
// Output: one item per 500 jobs: { rows: [{ job_id, skills, skills_version }] }.
import { tagJobs } from '../lib/skills.js';

const CHUNK = 500;

export function run() {
  const rows = tagJobs($input.all().map((item) => item.json), $('Skills config').first().json.data);
  const out = [];
  for (let start = 0; start < rows.length; start += CHUNK) out.push({ json: { rows: rows.slice(start, start + CHUNK) } });
  return out;
}
