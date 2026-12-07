// Code node "Build search request". Mode: Run Once for All Items.
//
// Input:  companies without a known job page (discovery-input.sql; may be one empty item).
// Needs:  "Models config" (config/models.json) and "Profile config" (config/profile.json).
// Output: one item { request_body, company_ids } for "Search with Claude".
import { buildDiscoveryRequest } from '../lib/discovery.js';

export function run() {
  const companies = $input.all().map((item) => item.json).filter((c) => c.company_id != null);
  const settings = $('Models config').first().json.data.discovery;
  const terms = $('Profile config').first().json.data.search_terms ?? [];
  return [{ json: { request_body: buildDiscoveryRequest({ companies, terms, settings }), company_ids: companies.map((c) => c.company_id) } }];
}
