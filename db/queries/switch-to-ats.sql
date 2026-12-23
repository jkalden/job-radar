-- Postgres node "Switch to ATS" in 10 Fetch Career Pages.
-- $1: [{ company_id, ats, slug, feed_url }] - companies whose career page
-- links to an ATS; from now on 08 Fetch Company Feeds reads that interface.
-- Its open positions come once as "Erstbestand". A feed another company
-- already uses is not taken twice, nor one that two pages of this run point to.
WITH s AS (
  SELECT DISTINCT ON (ats, slug) * FROM jsonb_to_recordset($1::jsonb) AS s (company_id bigint, ats text, slug text, feed_url text)
  ORDER BY ats, slug, company_id
), switched AS (
  UPDATE companies c
  SET ats = s.ats, ats_slug = s.slug, feed_url = s.feed_url, first_fetch_at = NULL, last_error = NULL
  FROM s
  WHERE c.id = s.company_id AND c.ats = 'careers'
    AND NOT EXISTS (SELECT 1 FROM companies o WHERE o.ats = s.ats AND o.ats_slug = s.slug)
  RETURNING c.id
)
SELECT count(*)::integer AS switched FROM switched;
