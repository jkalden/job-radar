-- Postgres node "Career pages" in 10 Fetch Career Pages: the career list pages
-- on the watchlist. `initial` marks a page never read completely: its open
-- postings are the one-time "Erstbestand".
SELECT id AS company_id, name, feed_url, first_fetch_at IS NULL AS initial
FROM companies
WHERE status = 'active' AND ats = 'careers'
ORDER BY id;
