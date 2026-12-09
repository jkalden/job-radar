-- Postgres node "Jobs" in 14 Jobs Page: every posting a model scored in the
-- last 30 days, one row per posting (posting_key; the best-rated variant).
-- Evaluations from before the three results (08.12.) get theirs from fit and
-- exclusions. Read-only; the page is served on localhost only.
-- $1: fit threshold (config/criteria.json)
SELECT * FROM (
  SELECT DISTINCT ON (COALESCE(j.posting_key, j.id::text))
         j.id AS job_id,
         j.title,
         j.company,
         j.location,
         j.url,
         j.first_seen_at,
         j.gone_at,
         e.fit,
         COALESCE(e.result, CASE WHEN cardinality(e.exclusions) > 0 THEN 'ausschluss'
                                 WHEN e.fit >= $1::integer THEN 'treffer'
                                 ELSE 'kein_treffer' END) AS result,
         e.outcome,
         e.reason,
         e.proof,
         e.gap,
         e.exclusions,
         e.review_points,
         e.notes,
         length(btrim(j.description)) < 300 AS title_only,
         (SELECT array_agg(DISTINCT s.name ORDER BY s.name)
          FROM job_sources js JOIN sources s ON s.id = js.source_id
          WHERE js.job_id = j.id) AS sources
  FROM jobs j
  JOIN evaluations e ON e.job_id = j.id
  WHERE e.outcome IN ('model_scored', 'unclear')
    AND j.first_seen_at > now() - interval '30 days'
  ORDER BY COALESCE(j.posting_key, j.id::text), e.fit DESC NULLS LAST, j.first_seen_at DESC, j.id
) postings
ORDER BY first_seen_at DESC, fit DESC NULLS LAST, job_id;
