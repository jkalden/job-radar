-- Postgres node "Known postings" in 10 Fetch Career Pages ("Always Output Data"
-- on): which of the listed job links the radar already has or has already
-- judged, so only new detail pages are fetched. $1: all listed ids as JSON array.
-- A posting the market scope dropped (scope_rejects) counts as known for 14 days
-- after its last detail fetch, plus 0 to 6 days per link so the re-checks spread
-- over a week instead of all falling on one day (each re-check keeps last_seen_at).
SELECT js.source_job_id
FROM job_sources js
WHERE js.source_id = 'watchlist'
  AND js.source_job_id IN (SELECT jsonb_array_elements_text($1::jsonb))
UNION
SELECT r.source_job_id
FROM scope_rejects r
WHERE r.source_id = 'watchlist'
  AND r.source_job_id IN (SELECT jsonb_array_elements_text($1::jsonb))
  AND r.last_seen_at > now() - interval '14 days' - (abs(hashtext(r.source_job_id)) % 7) * interval '1 day';
