-- Postgres node "Save feed results" in 08 Fetch Company Feeds and 10 Fetch Career Pages.
-- $1: [{ company_id, prefix, ok, error, ids }] from "Feed results" or "Career results"
-- Updates each company's last success / last error; only complete, successful
-- fetches count misses (two in a row, about a day apart, close a posting), see save_feed_results().
SELECT prefix, ok, missed, gone FROM save_feed_results($1::jsonb);
