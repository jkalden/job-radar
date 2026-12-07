// Imports workflows from workflows/ into the local n8n and publishes the
// active ones.
//
//   npm run import-workflows                      all files in workflows/
//   npm run import-workflows -- 01-fetch-arbeitnow.json
//
// A workflow that already exists (same name) is overwritten in place and
// keeps its id. Credentials are matched by type and name and must exist in
// n8n beforehand. A running n8n picks up published versions by itself.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { prepareImport } from './lib/clean-workflow.mjs';
import { compose, localCredentials, localWorkflows, n8n } from './lib/stack.mjs';

const DIR = 'workflows';
const CONTAINER_DIR = '/tmp/job-radar-import';

const requested = process.argv.slice(2).map((f) => basename(f));
const files = (requested.length ? requested : readdirSync(DIR).filter((f) => f.endsWith('.json'))).sort();
const workflows = files.map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')));

const workflowIds = new Map(localWorkflows().map((w) => [w.name, w.id]));
// New workflows get their id first, so references between them resolve.
const newId = () => randomBytes(12).toString('base64url').replace(/[-_]/g, '').slice(0, 16);
for (const workflow of workflows) {
  if (!workflowIds.has(workflow.name)) workflowIds.set(workflow.name, newId());
}
const credentials = localCredentials();
// A workflow whose credential does not exist yet (e.g. "Anthropic API" before
// it is set up in n8n) is skipped with a warning; the others are imported.
const prepared = [];
const preparedFiles = [];
workflows.forEach((w, i) => {
  try {
    prepared.push(prepareImport(w, { workflowIds, credentials }));
    preparedFiles.push(files[i]);
  } catch (error) {
    if (!/credential named .* found 0$/.test(error.message)) throw error;
    console.log(`SKIPPED (create the credential in n8n first): ${error.message}`);
  }
});

const temp = mkdtempSync(join(tmpdir(), 'job-radar-import-'));
try {
  prepared.forEach((w, i) => writeFileSync(join(temp, preparedFiles[i]), JSON.stringify(w)));
  compose(['exec', '-T', 'n8n', 'sh', '-c', `rm -rf ${CONTAINER_DIR} && mkdir -p ${CONTAINER_DIR}`]);
  compose(['cp', `${temp}/.`, `n8n:${CONTAINER_DIR}`]);
  process.stdout.write(n8n(['import:workflow', '--separate', `--input=${CONTAINER_DIR}/`]));
  compose(['exec', '-T', 'n8n', 'rm', '-rf', CONTAINER_DIR]);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

for (const workflow of prepared) {
  if (workflow.active) {
    process.stdout.write(n8n(['publish:workflow', `--id=${workflow.id}`]));
    console.log(`published: ${workflow.name}`);
  } else {
    console.log(`imported, not active: ${workflow.name}`);
  }
}

