-- Postgres node "Feeds to fetch" in 08 Fetch Personio: the active company
-- feeds of the watchlist. `initial` marks a company whose feed was never
-- fetched completely: its open positions are the one-time "Erstbestand".
SELECT id AS company_id, name, ats_slug AS slug, feed_url, first_fetch_at IS NULL AS initial
FROM companies
WHERE status = 'active'
ORDER BY id;
