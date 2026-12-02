// Exports the project's n8n workflows into workflows/, cleaned for the repo.
//
//   npm run export-workflows
//
// Uses the n8n CLI inside the running container. Only workflows whose name
// starts with a two-digit number ("01 Fetch Arbeitnow") are project workflows;
// anything else in the local n8n stays out. The raw export (which contains the
// owner's e-mail) only exists in a temporary folder and is deleted afterwards.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanWorkflow, PROJECT_WORKFLOW, workflowFileName } from './lib/clean-workflow.mjs';
import { compose } from './lib/stack.mjs';

const CONTAINER_DIR = '/tmp/job-radar-export';
const OUT_DIR = 'workflows';

const raw = mkdtempSync(join(tmpdir(), 'job-radar-export-'));
try {
  compose(['exec', '-T', 'n8n', 'sh', '-c', `rm -rf ${CONTAINER_DIR} && n8n export:workflow --all --separate --output=${CONTAINER_DIR}/`]);
  compose(['cp', `n8n:${CONTAINER_DIR}/.`, raw]);
  compose(['exec', '-T', 'n8n', 'rm', '-rf', CONTAINER_DIR]);

  const workflows = readdirSync(raw)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(raw, f), 'utf8')));
  const workflowNames = new Map(workflows.map((w) => [w.id, w.name]));

  mkdirSync(OUT_DIR, { recursive: true });
  const written = new Map();
  for (const workflow of workflows) {
    if (!PROJECT_WORKFLOW.test(workflow.name ?? '')) {
      console.log(`skipped (not a project workflow): ${workflow.name}`);
      continue;
    }
    if (workflow.isArchived) {
      console.log(`skipped (archived): ${workflow.name}`);
      continue;
    }
    const name = workflowFileName(workflow.name);
    if (written.has(name)) throw new Error(`two workflows map to ${name}: "${written.get(name)}" and "${workflow.name}"`);
    written.set(name, workflow.name);
    writeFileSync(join(OUT_DIR, name), `${JSON.stringify(cleanWorkflow(workflow, { workflowNames }), null, 2)}\n`);
    // n8n 2.x runs the published version; the export holds the saved draft.
    const state = !workflow.active
      ? '  (not active)'
      : workflow.activeVersionId && workflow.versionId !== workflow.activeVersionId
        ? '  (WARNING: saved draft differs from the published version, publish it in n8n)'
        : '';
    console.log(`${OUT_DIR}/${name}  <- ${workflow.name}${state}`);
  }
} finally {
  rmSync(raw, { recursive: true, force: true });
}
