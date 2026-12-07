-- Postgres node "Save feed results" in 08 Fetch Personio.
-- $1: [{ company_id, slug, ok, error, ids }] from "Feed results"
-- Updates each company's last success / last error; only complete, successful
-- fetches count misses (two in a row close a posting), see save_feed_results().
SELECT slug, ok, missed, gone FROM save_feed_results($1::jsonb);
