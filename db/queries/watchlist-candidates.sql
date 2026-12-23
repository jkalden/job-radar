-- Postgres node "Watchlist candidates" in 08 Fetch Company Feeds ("Always
-- Output Data" on). Companies worth watching that come from the radar's own
-- finds: the company of every job of the last 30 days that the model scored
-- at fit 6 or more, and of every alert posting without text rated fit 5 or
-- more by its title (so the weekly employer search finds its career page).
-- `url` is the job's link (it may point to an ATS or a career page), `slug`
-- a Personio address named in the posting's text. The Code node works out
-- the feed; companies already on the list keep theirs. A link from the agent
-- search counts only when the import took it for the employer's own page
-- (agent_page): it may be a job board the radar does not know.
-- `watched`: the name keys that have a feed already, so their robots.txt is not read every round.
SELECT DISTINCT j.company,
       CASE WHEN j.first_source_id <> 'agent'
              OR EXISTS (SELECT 1 FROM api_costs a WHERE a.job_id = j.id AND a.purpose = 'agent_page') THEN j.url END AS url,
       (regexp_match(lower(j.description), '([a-z0-9][a-z0-9-]{1,60})\.jobs\.personio\.(?:de|com)'))[1] AS slug,
       ARRAY(SELECT name_key FROM companies WHERE status = 'active') AS watched
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
WHERE j.company IS NOT NULL
  AND j.first_seen_at > now() - interval '30 days'
  AND ((e.outcome = 'model_scored' AND e.fit >= 6)
       OR (e.outcome IN ('model_scored', 'unclear') AND e.fit >= 5 AND length(btrim(j.description)) < 300))
  AND NOT EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.source_id = 'watchlist');
