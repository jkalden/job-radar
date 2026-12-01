// Minimal bundler for n8n Code nodes.
//
// A Code node holds one piece of JavaScript and cannot import local files.
// This turns an entry file under src/nodes plus everything it imports into
// one script: each module becomes a function that returns its exports, in
// dependency order, followed by a call to the entry's `run()`.
//
// Supported on purpose, nothing more:
//   import { a, b as c } from './relative.js';
//   export function / export async function / export const / export let / export class
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

const IMPORT = /^import\s+\{([^}]*)\}\s+from\s+['"]([^'"]+)['"];?[ \t]*\n?/gm;
const EXPORT = /^export\s+(?=(?:async\s+)?function\b|const\b|let\b|class\b)/gm;
const EXPORTED_NAME = /^export\s+(?:(?:async\s+)?function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm;
const LEFTOVER = /^\s*(?:import|export)\b.*$/m;

function parseModule(file, read) {
  const source = read(file).replace(/\r\n/g, '\n');
  const imports = [];
  let body = source.replace(IMPORT, (statement, names, specifier) => {
    if (!specifier.startsWith('.')) throw new Error(`${file}: cannot bundle "${specifier}", only relative imports`);
    imports.push({
      file: resolve(dirname(file), specifier),
      bindings: names
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => name.replace(/\s+as\s+/, ': ')),
    });
    return '';
  });
  const exports = [...body.matchAll(EXPORTED_NAME)].map((match) => match[1]);
  body = body.replace(EXPORT, '');

  const leftover = LEFTOVER.exec(body);
  if (leftover) throw new Error(`${file}: unsupported import/export syntax: ${leftover[0].trim()}`);
  return { file, imports, exports, body: body.trim() };
}

/**
 * @param entryFile absolute path of a file under src/nodes that exports `run`
 * @param options.root  folder that paths in the output are shown relative to
 * @param options.read  file reader, replaceable in tests
 * @returns the code to paste into the Code node
 */
export function bundle(entryFile, { root = process.cwd(), read = (file) => readFileSync(file, 'utf8') } = {}) {
  const shown = (file) => relative(root, file).replaceAll('\\', '/');
  const variable = (file) => `__${shown(file).replace(/\.js$/, '').replace(/[^A-Za-z0-9]+/g, '_')}`;

  const ordered = [];
  const state = new Map(); // file -> 'visiting' | 'done'
  const visit = (file, importedBy) => {
    if (state.get(file) === 'done') return;
    if (state.get(file) === 'visiting') throw new Error(`Circular import: ${shown(importedBy)} -> ${shown(file)}`);
    state.set(file, 'visiting');
    const module = parseModule(file, read);
    for (const dependency of module.imports) visit(dependency.file, file);
    state.set(file, 'done');
    ordered.push(module);
  };
  const entry = resolve(entryFile);
  visit(entry, entry);

  const entryModule = ordered.at(-1);
  if (!entryModule.exports.includes('run')) throw new Error(`${shown(entry)}: a node entry must export a function "run"`);

  const parts = [
    `// Generated from ${shown(entry)} by \`npm run build\`.`,
    '// Do not edit here: change the files under src/ and build again.',
  ];
  for (const module of ordered) {
    const imports = module.imports.map(
      (dependency) => `const { ${dependency.bindings.join(', ')} } = ${variable(dependency.file)};`,
    );
    parts.push(
      '',
      `// ---- ${shown(module.file)}`,
      `const ${variable(module.file)} = (() => {`,
      ...imports,
      module.body,
      `return { ${module.exports.join(', ')} };`,
      '})();',
    );
  }
  parts.push('', `return ${variable(entry)}.run();`, '');
  return asciiOnly(parts.join('\n'));
}

/**
 * Writes every non-ASCII character as a \uXXXX escape. The code then survives
 * any copy and paste, including tools that read the file in a legacy Windows
 * code page and turn "ä" into "Ã¤". The escape means the same character in
 * strings, regular expressions, template literals and identifiers, and is
 * harmless in comments.
 */
export function asciiOnly(code) {
  return code.replace(/[^\x00-\x7f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
