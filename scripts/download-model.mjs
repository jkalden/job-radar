// Downloads the embedding model files at a pinned revision and checks them.
//
//   npm run model:download
//
// multilingual-e5-small (MIT license) from Hugging Face, about 470 MB. The files
// go to models/ (git-ignored) and are mounted read-only into the embedder.
// Files that are already present with the right SHA-256 are not downloaded again.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const MODEL = 'intfloat/multilingual-e5-small';
const REVISION = '614241f622f53c4eeff9890bdc4f31cfecc418b3';
const TARGET = join('models', 'multilingual-e5-small');
// SHA-256 of the public model files (not secrets). Same values as embedder/server.py.
const FILES = {
  'onnx/model.onnx': 'ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665', // gitleaks:allow
  'onnx/tokenizer.json': '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39', // gitleaks:allow
};

function sha256(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
  });
}

for (const [name, expected] of Object.entries(FILES)) {
  const path = join(TARGET, name);
  if (existsSync(path) && (await sha256(path)) === expected) {
    console.log(`ok (present): ${path}`);
    continue;
  }
  const url = `https://huggingface.co/${MODEL}/resolve/${REVISION}/${name}`;
  console.log(`downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.partial`;
  await writeFile(partial, Buffer.from(await response.arrayBuffer()));
  const actual = await sha256(partial);
  if (actual !== expected) {
    rmSync(partial);
    throw new Error(`${name}: SHA-256 ${actual}, expected ${expected}`);
  }
  renameSync(partial, path);
  console.log(`ok (downloaded): ${path}`);
}
