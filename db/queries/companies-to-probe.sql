-- Postgres node "Companies to probe" in 08 Fetch Company Feeds: companies
-- that have no interface feed and were never probed: those still without any
-- feed, and those read from a career page (an ATS interface is better). At
-- most 25 per run.
SELECT id AS company_id, name
FROM companies
WHERE probed_at IS NULL AND (status = 'pending' OR ats = 'careers')
ORDER BY added_at, id
LIMIT 25;
