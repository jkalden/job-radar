// Search requests for Himalayas from config/scope.json ("himalayas_search").
// Only keyword searches, never the whole feed: the terms forbid a personal
// agent to collect data in bulk. Pure function, no n8n globals.

/** -> [{ q, country }], one per query; the HTTP node pages through each. */
export function himalayasRequests(scope) {
  const search = scope?.himalayas_search;
  const queries = Array.isArray(search?.queries) ? search.queries.map((q) => String(q).trim()).filter(Boolean) : [];
  if (queries.length === 0) throw new Error('scope config: himalayas_search.queries must list at least one search');
  if (typeof search.country !== 'string' || !/^[A-Z]{2}$/.test(search.country)) {
    throw new Error('scope config: himalayas_search.country must be a two-letter country code');
  }
  return [...new Set(queries)].map((q) => ({ q, country: search.country }));
}
