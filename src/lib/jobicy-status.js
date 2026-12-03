// Answers of Jobicy's batch status endpoint (/api/jobs/status?ids=...,
// at most 100 ids per request) -> rows for db/queries/save-jobicy-status.sql.
// Pure functions, no n8n globals.

const STATUSES = new Set(['active', 'closed', 'unknown']);

/**
 * @param responses response bodies, one per request
 * @returns [{ id: "165459", status: "active" | "closed" | "unknown" }]
 * Throws on anything that is not a successful status answer: a broken answer
 * must not be read as "every posting is closed".
 */
export function readJobicyStatuses(responses) {
  const rows = [];
  responses.forEach((body, index) => {
    if (body?.success !== true || !Array.isArray(body?.jobs)) {
      throw new Error(`Jobicy status answer ${index + 1}: not a successful response with a "jobs" list`);
    }
    for (const job of body.jobs) {
      if (job?.id == null || !STATUSES.has(job.status)) {
        throw new Error(`Jobicy status answer ${index + 1}: unexpected entry ${JSON.stringify(job).slice(0, 100)}`);
      }
      rows.push({ id: String(job.id), status: job.status });
    }
  });
  return rows;
}
