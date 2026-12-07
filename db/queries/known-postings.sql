-- Postgres node "Known postings" in 10 Fetch Career Pages ("Always Output Data"
-- on): which of the listed job links the radar already has, so only new
-- detail pages are fetched. $1: all listed ids as JSON array.
SELECT js.source_job_id
FROM job_sources js
WHERE js.source_id = 'watchlist'
  AND js.source_job_id IN (SELECT jsonb_array_elements_text($1::jsonb));
