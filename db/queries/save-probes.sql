-- Postgres node "Save probes" in 08 Fetch Personio.
-- $1: [{ company_id, slug }] - slug null: no Personio feed found under the company's name.
-- A slug another company already uses is not taken twice.
WITH p AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS p (company_id bigint, slug text)
), saved AS (
  UPDATE companies c
  SET probed_at = now(),
      status = CASE WHEN p.slug IS NOT NULL THEN 'active' ELSE 'no_feed' END,
      ats = CASE WHEN p.slug IS NOT NULL THEN 'personio' END,
      ats_slug = p.slug,
      feed_url = CASE WHEN p.slug IS NOT NULL THEN 'https://' || p.slug || '.jobs.personio.de/xml?language=de' END
  FROM p
  WHERE c.id = p.company_id
    AND c.status = 'pending'
    AND (p.slug IS NULL OR NOT EXISTS (SELECT 1 FROM companies o WHERE o.ats = 'personio' AND o.ats_slug = p.slug))
  RETURNING c.status
)
SELECT count(*) FILTER (WHERE status = 'active')::integer AS feeds_found,
       count(*) FILTER (WHERE status = 'no_feed')::integer AS no_feed
FROM saved;
