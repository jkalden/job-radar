-- Postgres node "Jobs" in 14 Jobs Page: every posting a model scored in the
-- last 30 days, one row per posting (posting_key; the best-rated variant),
-- plus every older posting that has an application status. Evaluations from
-- before the three results (08.12.) get theirs from fit and exclusions.
-- Read-only; the page is served on localhost only. Every row carries the
-- secret the page sends back with a status change (app_settings status_token).
-- $1: fit threshold (config/criteria.json)
WITH statuses AS (
  -- A variant that arrived after the status was set has none of its own.
  SELECT DISTINCT ON (COALESCE(posting_key, id::text))
         COALESCE(posting_key, id::text) AS posting,
         application_status
  FROM jobs
  WHERE application_status IS NOT NULL
  ORDER BY COALESCE(posting_key, id::text), application_status_at DESC
), verdicts AS (
  -- The candidate's relevance verdict, likewise per posting.
  SELECT DISTINCT ON (COALESCE(posting_key, id::text))
         COALESCE(posting_key, id::text) AS posting,
         relevance,
         relevance_source
  FROM jobs
  WHERE relevance IS NOT NULL
  ORDER BY COALESCE(posting_key, id::text), relevance_at DESC
)
SELECT * FROM (
  SELECT DISTINCT ON (COALESCE(j.posting_key, j.id::text))
         j.id AS job_id,
         j.title,
         j.company,
         j.location,
         j.url,
         j.first_seen_at,
         -- Age column and "younger than 24 h" filter (addendum 8): see first_signal.
         sig.signal_at,
         sig.basis AS signal_basis,
         j.gone_at,
         e.fit,
         -- A posting found closed on its own page shows as "geschlossen" (15 Recheck Postings).
         CASE WHEN e.closed_at IS NOT NULL THEN 'geschlossen' ELSE
         COALESCE(e.result, CASE WHEN cardinality(e.exclusions) > 0 THEN 'ausschluss'
                                 WHEN e.fit >= $1::integer THEN 'treffer'
                                 ELSE 'kein_treffer' END) END AS result,
         e.closed_reason,
         e.outcome,
         e.reason,
         e.proof,
         e.gap,
         e.exclusions,
         e.review_points,
         e.notes,
         to_char(e.application_deadline, 'YYYY-MM-DD') AS application_deadline,
         COALESCE(e.application_deadline < (now() AT TIME ZONE 'Europe/Berlin')::date, false) AS deadline_passed,
         s.application_status,
         v.relevance,
         v.relevance_source,
         length(btrim(j.description)) < 300 AS title_only,
         EXISTS (SELECT 1 FROM application_drafts d WHERE d.posting_key = j.posting_key AND d.status = 'ready') AS has_draft,
         (SELECT value FROM app_settings WHERE key = 'status_token') AS status_token,
         (SELECT array_agg(DISTINCT src.name ORDER BY src.name)
          FROM job_sources js JOIN sources src ON src.id = js.source_id
          WHERE js.job_id = j.id) AS sources
  FROM jobs j
  JOIN evaluations e ON e.job_id = j.id
  LEFT JOIN statuses s ON s.posting = COALESCE(j.posting_key, j.id::text)
  LEFT JOIN verdicts v ON v.posting = COALESCE(j.posting_key, j.id::text)
  LEFT JOIN LATERAL first_signal(j.posting_key) sig ON true
  WHERE e.outcome IN ('model_scored', 'unclear')
    AND (j.first_seen_at > now() - interval '30 days' OR s.application_status IS NOT NULL)
  ORDER BY COALESCE(j.posting_key, j.id::text), e.fit DESC NULLS LAST, j.first_seen_at DESC, j.id
) postings
ORDER BY first_seen_at DESC, fit DESC NULLS LAST, job_id;
