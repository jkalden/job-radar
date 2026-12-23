-- Postgres node "Feeds to fetch" in 08 Fetch Company Feeds: the active
-- company feeds of the watchlist that are read through an interface
-- (every ats but 'careers'; career pages run in 10 Fetch Career Pages).
-- Workable names no limit for its public endpoint, so it is read once a day, also after a failure. `initial` marks a company whose feed was never fetched completely:
-- its open positions are the one-time "Erstbestand".
SELECT id AS company_id, name, ats, ats_slug AS slug, feed_url, first_fetch_at IS NULL AS initial
FROM companies
WHERE status = 'active' AND ats <> 'careers'
  AND (ats <> 'workable' OR last_attempt_at IS NULL OR last_attempt_at < now() - interval '20 hours')
ORDER BY id;
