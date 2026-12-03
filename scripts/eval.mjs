// Runs the invented test postings through market scope and rules.
//
//   npm run eval                                     with config/criteria.example.json (reproducible)
//   npm run eval -- --criteria config/criteria.json  with your own criteria
//
// Exit code 1 when a case deviates, so the eval can guard changes to rules
// and scope. The cases are invented and live in the repository (eval/cases.json).
import { readFileSync } from 'node:fs';
import { createRules } from '../src/lib/rules.js';
import { createScopeFilter } from '../src/lib/scope.js';
import { checkCases, formatEval, runRulesEval } from './lib/eval-cases.mjs';

const flag = process.argv.indexOf('--criteria');
const criteriaFile = flag >= 0 ? process.argv[flag + 1] : 'config/criteria.example.json';
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

const cases = checkCases(read('eval/cases.json'));
const results = runRulesEval(cases, createScopeFilter(read('config/scope.json')), createRules(read(criteriaFile)));
process.stdout.write(formatEval(results, cases, { criteriaFile }));
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
