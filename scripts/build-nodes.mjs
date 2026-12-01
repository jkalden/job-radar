// Builds the code for every n8n Code node: src/nodes/<name>.js -> dist/<name>.js.
// The content of the dist file is what goes into the Code node.
//
//   npm run build
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { bundle } from './lib/bundle.mjs';

const root = process.cwd();
const sourceDir = resolve(root, 'src/nodes');
const targetDir = resolve(root, 'dist');

mkdirSync(targetDir, { recursive: true });
const entries = readdirSync(sourceDir).filter((name) => name.endsWith('.js')).sort();

for (const name of entries) {
  const code = bundle(join(sourceDir, name), { root });
  // n8n runs the code as the body of an async function. Compiling it the same
  // way catches syntax errors here instead of in the workflow.
  new vm.Script(`(async function () {\n${code}\n})`, { filename: `dist/${name}` });
  writeFileSync(join(targetDir, name), code);
  console.log(`dist/${name}  ${code.split('\n').length} lines`);
}
console.log(`Built ${entries.length} Code node(s).`);
