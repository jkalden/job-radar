// Code node "Links to check". Mode: Run Once for All Items.
//
// Input:  the rows of "Save lookup cost" ({ job_id, url }).
// Output: one item { job_id, url, robots_url } per job with a link.
export function run() {
  return $input.all()
    .filter((item) => typeof item.json.url === 'string' && /^https:\/\/[^/]+/.test(item.json.url))
    .map((item) => ({ json: { job_id: item.json.job_id, url: item.json.url, robots_url: item.json.url.replace(/^(https:\/\/[^/?#]+).*$/, '$1/robots.txt') } }));
}
