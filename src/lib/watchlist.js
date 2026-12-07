// Watchlist bookkeeping for 08 Fetch Personio. Pure functions, no n8n globals.
import { normalizeCompany } from './dedupe-key.js';
import { parsePersonioXml, personioCandidates } from './personio.js';

/** Candidate rows ({ company, slug }) -> rows for save-watchlist-companies.sql, one per company key. */
export function watchlistRows(candidates, origin) {
  const rows = new Map();
  for (const { company, slug } of candidates) {
    const name = String(company ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    const nameKey = normalizeCompany(name);
    if (!nameKey) continue;
    const known = rows.get(nameKey);
    if (!known || (!known.slug && slug)) rows.set(nameKey, { name, name_key: nameKey, slug: slug || null, origin });
  }
  return [...rows.values()];
}

/** Pending companies -> one probe request per candidate feed address. */
export function probeRequests(companies) {
  return companies.flatMap((c) => personioCandidates(c.name).map((candidate) => ({ company_id: c.company_id, ...candidate })));
}

/**
 * Probe answers (same order as the requests) -> one result per company: the
 * first candidate that answered with a complete Personio feed, else null.
 */
export function pickFeeds(requests, responses) {
  const found = new Map();
  const taken = new Set();
  requests.forEach((request, i) => {
    if (!found.has(request.company_id)) found.set(request.company_id, null);
    if (found.get(request.company_id) || taken.has(request.slug)) return;
    if (parsePersonioXml(responses[i]?.data).complete) {
      found.set(request.company_id, request.slug);
      taken.add(request.slug);
    }
  });
  return [...found].map(([company_id, slug]) => ({ company_id, slug }));
}

