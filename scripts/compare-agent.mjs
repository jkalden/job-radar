// Compares the radar with a job list from an agent-based search.
//
//   npm run compare:agent -- private/agent-search/2026-12-03.md
//
// Jobs the radar only has from an earlier `npm run agent:import` count as missing.
import { compareListFile } from './lib/agent-list.mjs';

if (!process.argv[2]) {
  console.error('Usage: npm run compare:agent -- private/agent-search/<list>');
  process.exit(2);
}
compareListFile(process.argv[2]);
