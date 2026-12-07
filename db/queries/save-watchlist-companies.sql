-- Postgres node "Save new companies" in 08 Fetch Company Feeds, the seed
-- script and the weekly employer search.
-- $1: [{ name, name_key, ats, slug, feed_url, origin }] - with a feed_url the
-- company is read from the next run on (status active); without one it is
-- probed or searched later (status pending). A company already on the list
-- only gets a feed when it has none yet; a new seed run corrects its own entries.
WITH c AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS c (name text, name_key text, ats text, slug text, feed_url text, origin text)
), saved AS (
  INSERT INTO companies (name, name_key, ats, ats_slug, feed_url, status, origin)
  SELECT c.name, c.name_key, c.ats, c.slug, c.feed_url,
         CASE WHEN c.feed_url IS NOT NULL THEN 'active' ELSE 'pending' END,
         c.origin
  FROM c
  WHERE c.slug IS NULL OR NOT EXISTS (SELECT 1 FROM companies o WHERE o.ats = c.ats AND o.ats_slug = c.slug)
  ON CONFLICT (name_key) DO UPDATE
    SET ats = EXCLUDED.ats, ats_slug = EXCLUDED.ats_slug, feed_url = EXCLUDED.feed_url, status = 'active', last_error = NULL
    WHERE EXCLUDED.feed_url IS NOT NULL
      AND (companies.status <> 'active' OR (companies.origin = 'seed' AND EXCLUDED.origin = 'seed' AND companies.feed_url IS DISTINCT FROM EXCLUDED.feed_url))
  RETURNING id, (xmax = 0) AS inserted
)
SELECT count(*) FILTER (WHERE inserted)::integer AS added,
       count(*) FILTER (WHERE NOT inserted)::integer AS updated
FROM saved;
