-- Postgres node "Save new companies" in 08 Fetch Personio, and the seed script.
-- $1: [{ name, name_key, slug, origin }] - with a slug the feed address is
-- known (status active), without one it is probed later (status pending).
WITH c AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS c (name text, name_key text, slug text, origin text)
), added AS (
  INSERT INTO companies (name, name_key, ats, ats_slug, feed_url, status, origin)
  SELECT c.name, c.name_key,
         CASE WHEN c.slug IS NOT NULL THEN 'personio' END,
         c.slug,
         CASE WHEN c.slug IS NOT NULL THEN 'https://' || c.slug || '.jobs.personio.de/xml?language=de' END,
         CASE WHEN c.slug IS NOT NULL THEN 'active' ELSE 'pending' END,
         c.origin
  FROM c
  ON CONFLICT DO NOTHING
  RETURNING id
)
SELECT count(*)::integer AS added FROM added;
