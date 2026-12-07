// Code node "New detail pages". Mode: Run Once for All Items.
//
// Input:  rows of known-postings.sql (may be one empty item).
// Needs:  "Find job links" and "Career pages".
// Output: one item per job link the radar does not have yet: { company_id, name, initial, url }.
export function run() {
  const known = new Set($input.all().map((item) => item.json.source_job_id).filter(Boolean));
  const companies = new Map($('Career pages').all().map((item) => [item.json.company_id, item.json]));
  const out = [];
  for (const page of $('Find job links').first().json.pages) {
    if (!page.ok) continue;
    const company = companies.get(page.company_id);
    for (const url of page.links) {
      if (!known.has(`${page.prefix}${url}`)) out.push({ json: { company_id: page.company_id, name: company.name, initial: company.initial, url } });
    }
  }
  return out;
}
