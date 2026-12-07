-- Postgres node "Save probes" in 08 Fetch Company Feeds.
-- $1: [{ company_id, ats, slug, feed_url }] - ats null: no feed found under the company's name.
-- A found interface feed replaces a career page; a company without any feed
-- becomes 'no_feed' (the weekly employer search may still find its page).
-- A feed another company already uses is not taken twice.
WITH p AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS p (company_id bigint, ats text, slug text, feed_url text)
), found AS (
  UPDATE companies c
  SET probed_at = now(), status = 'active', ats = p.ats, ats_slug = p.slug, feed_url = p.feed_url, last_error = NULL
  FROM p
  WHERE c.id = p.company_id AND p.ats IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM companies o WHERE o.ats = p.ats AND o.ats_slug = p.slug)
  RETURNING c.id
), missed AS (
  UPDATE companies c
  SET probed_at = now(), status = CASE WHEN c.status = 'pending' THEN 'no_feed' ELSE c.status END
  FROM p
  WHERE c.id = p.company_id AND p.ats IS NULL
  RETURNING c.id
)
SELECT (SELECT count(*) FROM found)::integer AS feeds_found, (SELECT count(*) FROM missed)::integer AS no_feed;
