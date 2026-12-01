// Source response -> list of unified jobs that are inside the market scope.
import { normalizeArbeitnow } from './normalize.js';
import { createScopeFilter } from './scope.js';

/**
 * @param pages  response bodies of the Arbeitnow API, one per page
 * @param scope  content of config/scope.json
 * @returns unified jobs with an extra `scope_keywords` field
 *
 * Throws when a page does not look like an API response. An error page must
 * not be mistaken for "no jobs today": later stages treat missing jobs as gone.
 */
export function collectArbeitnow(pages, scope) {
  const inScope = createScopeFilter(scope);
  const jobs = [];
  pages.forEach((page, index) => {
    if (!Array.isArray(page?.data)) throw new Error(`Arbeitnow page ${index + 1}: no "data" array in the response`);
    for (const entry of page.data) {
      const job = normalizeArbeitnow(entry);
      if (!job) continue;
      const { in_scope: isInScope, matched } = inScope(job);
      if (isInScope) jobs.push({ ...job, scope_keywords: matched });
    }
  });
  return jobs;
}
