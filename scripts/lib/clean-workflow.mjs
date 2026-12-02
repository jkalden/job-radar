// Converts workflows between n8n's export format and the form in the repo.
//
// n8n's export carries local and personal data: the owner's name and e-mail
// (in `shared`), version ids, timestamps, pinned node output and static data.
// The repo copy keeps only what is needed to rebuild the workflow. References
// to local ids (credentials, the error workflow) are stored by name and
// resolved again on import, so the files work on any n8n instance.

/** Top-level fields kept, in this order. Everything else is dropped. */
const KEEP = ['name', 'active', 'nodes', 'connections', 'settings'];

/** Workflows that belong to the project start with a two-digit number. */
export const PROJECT_WORKFLOW = /^\d{2} /;

/**
 * @param workflow       one workflow as `n8n export:workflow` writes it
 * @param workflowNames  Map of workflow id -> name, to store the error workflow by name
 */
export function cleanWorkflow(workflow, { workflowNames = new Map() } = {}) {
  if (!workflow || typeof workflow.name !== 'string' || !Array.isArray(workflow.nodes)) {
    throw new Error('not an n8n workflow export');
  }
  const clean = {};
  for (const key of KEEP) {
    if (workflow[key] !== undefined) clean[key] = structuredClone(workflow[key]);
  }
  clean.active = Boolean(workflow.active);
  for (const node of clean.nodes) {
    // Keep which credential a node needs, not the local credential id.
    if (node.credentials) {
      node.credentials = Object.fromEntries(
        Object.entries(node.credentials).map(([type, ref]) => [type, { name: ref?.name ?? type }]),
      );
    }
  }
  if (clean.settings?.errorWorkflow) {
    const name = workflowNames.get(clean.settings.errorWorkflow);
    if (!name) throw new Error(`${workflow.name}: error workflow ${clean.settings.errorWorkflow} not found`);
    clean.settings.errorWorkflow = { name };
  }
  return clean;
}

/**
 * Turns a repo workflow back into what `n8n import:workflow` expects.
 * @param workflowIds  Map of name -> id of the workflows in the local n8n
 * @param credentials  list of { id, name, type } of the local credentials
 * @param newId        id for a workflow that does not exist locally yet
 */
export function prepareImport(workflow, { workflowIds, credentials, newId }) {
  const result = structuredClone(workflow);
  result.id = workflowIds.get(workflow.name) ?? newId;
  if (!result.id) throw new Error(`${workflow.name}: no id`);
  for (const node of result.nodes) {
    for (const [type, ref] of Object.entries(node.credentials ?? {})) {
      const matches = credentials.filter((c) => c.type === type && c.name === ref.name);
      if (matches.length !== 1) {
        throw new Error(`${workflow.name} / ${node.name}: needs one ${type} credential named "${ref.name}", found ${matches.length}`);
      }
      node.credentials[type] = { id: matches[0].id, name: ref.name };
    }
  }
  const errorWorkflow = result.settings?.errorWorkflow;
  if (errorWorkflow && typeof errorWorkflow === 'object') {
    const id = workflowIds.get(errorWorkflow.name);
    if (!id) throw new Error(`${workflow.name}: error workflow "${errorWorkflow.name}" must be imported first`);
    result.settings.errorWorkflow = id;
  }
  return result;
}

/** "01 Fetch Arbeitnow" -> "01-fetch-arbeitnow.json" */
export function workflowFileName(name) {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) throw new Error(`cannot build a file name from "${name}"`);
  return `${slug}.json`;
}
