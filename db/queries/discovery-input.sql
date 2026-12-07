-- Postgres node "Companies without a page" in 11 Find Employers ("Always
-- Output Data" on): companies the radar knows by name only, not searched in
-- the last 60 days; companies from its own finds first. At most 10 a week.
SELECT id AS company_id, name
FROM companies
WHERE status IN ('pending', 'no_feed')
  AND (searched_at IS NULL OR searched_at < now() - interval '60 days')
ORDER BY (origin = 'found') DESC, added_at DESC, id
LIMIT 10;
