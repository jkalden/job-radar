-- Postgres node "Watchlist candidates" in 08 Fetch Personio ("Always Output
-- Data" on). Companies worth watching that come from the radar's own finds:
--   - a Personio link in a job that passed the rules (exact feed address)
--   - the company of a job the morning digest recommended (feed to be probed)
-- The Code node computes the company key; known companies are skipped on insert.
SELECT DISTINCT j.company, m[1] AS slug
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
CROSS JOIN LATERAL regexp_matches(lower(j.url || ' ' || j.description), '([a-z0-9][a-z0-9-]{1,60})\.jobs\.personio\.(?:de|com)', 'g') AS m
WHERE e.outcome IN ('rules_passed', 'model_scored', 'unclear')
  AND j.company IS NOT NULL
  AND j.first_seen_at > now() - interval '30 days'
UNION
SELECT DISTINCT j.company, NULL
FROM jobs j
JOIN notification_jobs nj ON nj.job_id = j.id
WHERE j.company IS NOT NULL;
