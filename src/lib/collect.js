// Source response -> list of unified jobs that are inside the market scope.
import { normalizeArbeitnow } from './normalize.js';
import { normalizeHimalayas } from './normalize-himalayas.js';
import { normalizeJobicy } from './normalize-jobicy.js';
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

/**
 * @param pages  response bodies of the Jobicy Jobs API, one per cursor page
 * @param scope  content of config/scope.json
 * Throws when a page is not a successful API response.
 */
export function collectJobicy(pages, scope) {
  const inScope = createScopeFilter(scope);
  const jobs = [];
  pages.forEach((page, index) => {
    if (page?.success === false || !Array.isArray(page?.jobs)) {
      throw new Error(`Jobicy page ${index + 1}: no "jobs" array in the response`);
    }
    for (const entry of page.jobs) {
      const job = normalizeJobicy(entry);
      if (!job) continue;
      const { in_scope: isInScope, matched } = inScope(job);
      if (isInScope) jobs.push({ ...job, scope_keywords: matched });
    }
  });
  return jobs;
}

/**
 * @param pages  answers of the Himalayas search API, several queries with
 *               several pages each; the same job can come back more than once
 * @param scope  content of config/scope.json
 * Throws when a page is not a search answer.
 */
export function collectHimalayas(pages, scope) {
  const inScope = createScopeFilter(scope);
  const seen = new Set();
  const jobs = [];
  pages.forEach((page, index) => {
    if (!Array.isArray(page?.jobs)) throw new Error(`Himalayas page ${index + 1}: no "jobs" array in the response`);
    for (const entry of page.jobs) {
      const job = normalizeHimalayas(entry);
      if (!job || seen.has(job.source_job_id)) continue;
      seen.add(job.source_job_id);
      const { in_scope: isInScope, matched } = inScope(job);
      if (isInScope) jobs.push({ ...job, scope_keywords: matched });
    }
  });
  return jobs;
}
