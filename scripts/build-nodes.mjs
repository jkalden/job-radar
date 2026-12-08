// Builds the code for every n8n Code node: src/nodes/<name>.js -> dist/<name>.js,
// and puts it into the Code nodes of the workflows in workflows/. The queries
// of the Postgres nodes come from db/queries/ the same way, so a query is
// written in exactly one place.
//
//   npm run build    build and update workflows/*.json
//   npm run check    fail if a workflow holds code or SQL that differs from its source
//
// A node is linked to its source by its first line:
//   Code node      "// Generated from src/nodes/<name>.js by `npm run build`."
//   Postgres node  "-- Generated from db/queries/<name>.sql by `npm run build`."
// Both commands fail on a Postgres query without that line: it would be a
// second copy of the SQL that nothing checks.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { bundle } from './lib/bundle.mjs';

const checkOnly = process.argv.includes('--check');
const root = process.cwd();
const sourceDir = resolve(root, 'src/nodes');
const queryDir = resolve(root, 'db/queries');
const targetDir = resolve(root, 'dist');
const workflowDir = resolve(root, 'workflows');

// Per node type: the parameter that holds the source, and how its first line names the file.
const LINKS = {
  'n8n-nodes-base.code': { field: 'jsCode', pattern: /^\/\/ Generated from (src\/nodes\/[\w-]+\.js) by `npm run build`\./ },
  'n8n-nodes-base.postgres': { field: 'query', pattern: /^-- Generated from (db\/queries\/[\w-]+\.sql) by `npm run build`\./ },
};

const code = new Map();
for (const name of readdirSync(sourceDir).filter((n) => n.endsWith('.js')).sort()) {
  const built = bundle(join(sourceDir, name), { root });
  // n8n runs the code as the body of an async function. Compiling it the same
  // way catches syntax errors here instead of in the workflow.
  new vm.Script(`(async function () {\n${built}\n})`, { filename: `dist/${name}` });
  code.set(`src/nodes/${name}`, built);
}
const queries = new Map();
for (const name of readdirSync(queryDir).filter((n) => n.endsWith('.sql')).sort()) {
  const source = `db/queries/${name}`;
  // Comment lines stay in the file: n8n fills "$1" into the query text, comments
  // included, so a value with a line break would turn the rest of a comment into SQL.
  const sql = readFileSync(join(queryDir, name), 'utf8').split(/\r?\n/).filter((line) => !/^\s*--/.test(line)).join('\n').trim();
  queries.set(source, `-- Generated from ${source} by \`npm run build\`.\n${sql}`);
}
const sources = new Map([...code, ...queries]);

if (!checkOnly) {
  mkdirSync(targetDir, { recursive: true });
  for (const [source, built] of code) {
    const name = source.replace('src/nodes/', '');
    writeFileSync(join(targetDir, name), built);
    console.log(`dist/${name}  ${built.split('\n').length} lines`);
  }
}

const stale = [];
const unlinked = [];
for (const file of readdirSync(workflowDir).filter((f) => f.endsWith('.json')).sort()) {
  const path = join(workflowDir, file);
  const workflow = JSON.parse(readFileSync(path, 'utf8'));
  let changed = false;
  for (const node of workflow.nodes) {
    const link = LINKS[node.type];
    const current = link ? node.parameters?.[link.field] : undefined;
    if (typeof current !== 'string') continue;
    const source = link.pattern.exec(current)?.[1];
    if (!source) {
      if (link.field === 'query') unlinked.push(`workflows/${file} / ${node.name}`);
      continue;
    }
    const fresh = sources.get(source);
    if (!fresh) throw new Error(`workflows/${file} / ${node.name}: ${source} does not exist`);
    if (current !== fresh) {
      stale.push(`workflows/${file} / ${node.name} (${source})`);
      node.parameters[link.field] = fresh;
      changed = true;
    }
  }
  if (changed && !checkOnly) writeFileSync(path, `${JSON.stringify(workflow, null, 2)}\n`);
}

if (unlinked.length) {
  console.error(`Postgres queries not linked to a file in db/queries:\n  ${unlinked.join('\n  ')}`);
  process.exit(1);
}
if (checkOnly) {
  if (stale.length) {
    console.error(`Nodes out of date, run npm run build:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log('All Code and Postgres nodes match their sources.');
} else {
  for (const entry of stale) console.log(`updated ${entry}`);
  console.log(`Built ${code.size} Code node(s), linked ${queries.size} query file(s).`);
}
