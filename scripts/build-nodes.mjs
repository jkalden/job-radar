// Builds the code for every n8n Code node: src/nodes/<name>.js -> dist/<name>.js,
// and puts it into the Code nodes of the workflows in workflows/.
//
//   npm run build    build and update workflows/*.json
//   npm run check    fail if a workflow holds code that differs from a fresh build
//
// A Code node is linked to its source by the first line of its code:
// "// Generated from src/nodes/<name>.js by `npm run build`."
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { bundle } from './lib/bundle.mjs';

const checkOnly = process.argv.includes('--check');
const root = process.cwd();
const sourceDir = resolve(root, 'src/nodes');
const targetDir = resolve(root, 'dist');
const workflowDir = resolve(root, 'workflows');
const GENERATED = /^\/\/ Generated from (src\/nodes\/[\w-]+\.js) by `npm run build`\./;

const built = new Map();
for (const name of readdirSync(sourceDir).filter((n) => n.endsWith('.js')).sort()) {
  const code = bundle(join(sourceDir, name), { root });
  // n8n runs the code as the body of an async function. Compiling it the same
  // way catches syntax errors here instead of in the workflow.
  new vm.Script(`(async function () {\n${code}\n})`, { filename: `dist/${name}` });
  built.set(`src/nodes/${name}`, code);
}

if (!checkOnly) {
  mkdirSync(targetDir, { recursive: true });
  for (const [source, code] of built) {
    const name = source.replace('src/nodes/', '');
    writeFileSync(join(targetDir, name), code);
    console.log(`dist/${name}  ${code.split('\n').length} lines`);
  }
}

const stale = [];
for (const file of readdirSync(workflowDir).filter((f) => f.endsWith('.json')).sort()) {
  const path = join(workflowDir, file);
  const workflow = JSON.parse(readFileSync(path, 'utf8'));
  let changed = false;
  for (const node of workflow.nodes) {
    const code = node.type === 'n8n-nodes-base.code' ? node.parameters?.jsCode : undefined;
    const source = typeof code === 'string' ? GENERATED.exec(code)?.[1] : undefined;
    if (!source) continue;
    const fresh = built.get(source);
    if (!fresh) throw new Error(`workflows/${file} / ${node.name}: ${source} does not exist`);
    if (code !== fresh) {
      stale.push(`workflows/${file} / ${node.name} (${source})`);
      node.parameters.jsCode = fresh;
      changed = true;
    }
  }
  if (changed && !checkOnly) writeFileSync(path, `${JSON.stringify(workflow, null, 2)}\n`);
}

if (checkOnly) {
  if (stale.length) {
    console.error(`Code nodes out of date, run npm run build:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log('All Code nodes match their sources.');
} else {
  for (const entry of stale) console.log(`updated ${entry}`);
  console.log(`Built ${built.size} Code node(s).`);
}
