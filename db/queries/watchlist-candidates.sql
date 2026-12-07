-- Postgres node "Watchlist candidates" in 08 Fetch Company Feeds ("Always
-- Output Data" on). Companies worth watching that come from the radar's own
-- finds: the company of every job of the last 30 days that the model scored
-- at fit 6 or more. `url` is the job's link (it may point to an ATS or a career
-- page), `slug` a Personio address named in the posting's text. The Code node
-- works out the feed; companies already on the list keep theirs.
SELECT DISTINCT j.company, j.url, (regexp_match(lower(j.description), '([a-z0-9][a-z0-9-]{1,60})\.jobs\.personio\.(?:de|com)'))[1] AS slug
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
WHERE j.company IS NOT NULL
  AND j.first_seen_at > now() - interval '30 days'
  AND e.outcome = 'model_scored' AND e.fit >= 6
  AND NOT EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.source_id = 'watchlist');
