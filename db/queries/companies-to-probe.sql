-- Postgres node "Companies to probe" in 08 Fetch Personio: watchlist
-- companies without a known feed yet, at most 25 per run.
SELECT id AS company_id, name
FROM companies
WHERE status = 'pending'
ORDER BY added_at, id
LIMIT 25;
