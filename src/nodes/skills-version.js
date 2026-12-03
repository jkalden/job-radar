// Code node "Skills version". Mode: Run Once for All Items.
//
// Needs:  a node named "Skills config" ("Extract from File", JSON) whose first
//         item holds config/skills.json under `data`.
// Output: one item { version } for "Jobs to tag".
import { skillsVersion } from '../lib/skills.js';

export function run() {
  return [{ json: { version: skillsVersion($('Skills config').first().json.data) } }];
}
