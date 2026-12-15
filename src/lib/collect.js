// Source response -> list of unified jobs that are inside the market scope.
import { normalizeArbeitnow } from './normalize.js';
import { normalizeHimalayas } from './normalize-himalayas.js';
import { normalizeJobicy } from './normalize-jobicy.js';
import { createScopeFilter, keepInScope } from './scope.js';

// Per source: where a page holds its entries (null when the page is no API answer) and how one is read.
const SOURCES = {
  arbeitnow: { name: 'Arbeitnow', field: 'data', entries: (page) => page?.data, normalize: normalizeArbeitnow },
  jobicy: { name: 'Jobicy', field: 'jobs', entries: (page) => (page?.success === false ? null : page?.jobs), normalize: normalizeJobicy },
  himalayas: { name: 'Himalayas', field: 'jobs', entries: (page) => page?.jobs, normalize: normalizeHimalayas },
};

/**
 * @param pages response bodies of one source, one per page; several queries
 *              (Himalayas) can return the same job more than once, it is kept once
 * @param scope content of config/scope.json
 * @returns unified jobs with an extra `scope_keywords` field
 *
 * Throws when a page does not look like an API response. An error page must
 * not be mistaken for "no jobs today": later stages treat missing jobs as gone.
 */
function collect(source, pages, scope, rejects = null) {
  const seen = new Set();
  const jobs = [];
  pages.forEach((page, index) => {
    const entries = source.entries(page);
    if (!Array.isArray(entries)) throw new Error(`${source.name} page ${index + 1}: no "${source.field}" array in the response`);
    for (const entry of entries) {
      const job = source.normalize(entry);
      if (!job || seen.has(job.source_job_id)) continue;
      seen.add(job.source_job_id);
      jobs.push(job);
    }
  });
  return keepInScope(jobs, createScopeFilter(scope), rejects);
}

// `rejects`, when given, collects the postings outside the scope (scope.js).
export const collectArbeitnow = (pages, scope, rejects) => collect(SOURCES.arbeitnow, pages, scope, rejects);
export const collectJobicy = (pages, scope, rejects) => collect(SOURCES.jobicy, pages, scope, rejects);
export const collectHimalayas = (pages, scope, rejects) => collect(SOURCES.himalayas, pages, scope, rejects);
