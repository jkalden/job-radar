// Turns a workflow as n8n exports it into the form that goes into the repo.
//
// n8n's export carries local and personal data: the owner's name and e-mail
// (in `shared`), instance and version ids, timestamps, pinned node output and
// static data. Only what is needed to rebuild the workflow is kept, so the
// repo copy is safe to publish and changes only when the workflow changes.

/** Top-level fields kept, in this order. Everything else is dropped. */
const KEEP = ['name', 'nodes', 'connections', 'settings'];

/** Node fields that only describe the local instance. */
const DROP_NODE = new Set(['id', 'webhookId']);

/** Workflows that belong to the project start with a two-digit number. */
export const PROJECT_WORKFLOW = /^\d{2} /;

export function cleanWorkflow(workflow) {
  if (!workflow || typeof workflow.name !== 'string' || !Array.isArray(workflow.nodes)) {
    throw new Error('not an n8n workflow export');
  }
  const clean = {};
  for (const key of KEEP) {
    if (workflow[key] !== undefined) clean[key] = workflow[key];
  }
  clean.nodes = workflow.nodes.map((node) => {
    const copy = {};
    for (const [key, value] of Object.entries(node)) {
      if (!DROP_NODE.has(key)) copy[key] = value;
    }
    // Keep which credential a node needs, not the local credential id.
    if (copy.credentials) {
      copy.credentials = Object.fromEntries(
        Object.entries(copy.credentials).map(([type, ref]) => [type, { name: ref?.name ?? type }]),
      );
    }
    return copy;
  });
  return clean;
}

/** "01 Fetch Arbeitnow" -> "01-fetch-arbeitnow.json" */
export function workflowFileName(name) {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) throw new Error(`cannot build a file name from "${name}"`);
  return `${slug}.json`;
}
