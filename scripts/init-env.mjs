// Creates .env from .env.example and fills every empty value with a random secret.
// Never overwrites an existing .env and never prints a secret.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const SOURCE = '.env.example';
const TARGET = '.env';

if (existsSync(TARGET)) {
  console.error(`${TARGET} already exists. Delete it first if you really want a new one.`);
  process.exit(1);
}

const generated = [];
const lines = readFileSync(SOURCE, 'utf8')
  .split(/\r?\n/)
  .map((line) => {
    const match = /^([A-Z0-9_]+)=$/.exec(line);
    if (!match) return line;
    generated.push(match[1]);
    // Hex only: safe inside a database URL without escaping.
    return `${match[1]}=${randomBytes(24).toString('hex')}`;
  });

writeFileSync(TARGET, lines.join('\n'), { mode: 0o600 });
console.log(`Wrote ${TARGET}. Generated random values for: ${generated.join(', ')}`);
