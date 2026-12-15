-- Postgres node "Digest jobs" in 03 Morning Digest ("Always Output Data" on,
-- so a day without jobs still produces a message).
-- Recommendations: scored by a model with at least the fit threshold, no hard
-- criterion clearly violated, still online, its application deadline (if any)
-- not passed, seen within the last 14 days, and
-- the posting never reported before - under no source and no title variant
-- (posting_key). One row per posting; jobs from the first fetch of a newly
-- watched company come last, marked as "Erstbestand". Alert postings known
-- only by a promising title ("anzeige_oeffnen") come too, in their own
-- section; a posting found closed on its own page (15 Recheck Postings) never.
-- $1: fit threshold (config/criteria.json)
WITH reported AS (
  SELECT DISTINCT j.posting_key
  FROM notification_jobs nj
  JOIN notifications n ON n.id = nj.notification_id AND n.kind = 'morning_digest'
  JOIN jobs j ON j.id = nj.job_id
), candidates AS (
  SELECT DISTINCT ON (j.posting_key)
         j.id AS job_id,
         j.title,
         j.company,
         j.location,
         j.url,
         j.first_seen_at,
         s.name AS source_name,
         e.fit,
         e.reason,
         e.confidence,
         e.open_points,
         e.result,
         e.review_points,
         e.notes,
         e.proof,
         e.gap,
         -- Only in the stored answer, not in its own column: older answers have none.
         (SELECT ea.evaluation->>'company_summary' FROM evaluation_attempts ea
          WHERE ea.job_id = j.id AND ea.model = e.decided_by_model AND ea.evaluation IS NOT NULL
          ORDER BY ea.id DESC LIMIT 1) AS company_summary,
         e.remote_share,
         e.salary_max_eur_per_year,
         (j.salary_min IS NOT NULL OR j.salary_max IS NOT NULL) AS salary_stated,
         EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.initial_load) AS initial_load
  FROM jobs j
  JOIN evaluations e ON e.job_id = j.id
  JOIN sources s ON s.id = j.first_source_id
  WHERE e.outcome = 'model_scored'
    AND (e.fit >= $1::integer OR e.result = 'anzeige_oeffnen')
    AND cardinality(e.exclusions) = 0
    AND e.closed_at IS NULL
    AND j.gone_at IS NULL
    -- A deadline that passed after scoring: no longer worth reporting (addendum 4).
    AND (e.application_deadline IS NULL OR e.application_deadline >= (now() AT TIME ZONE 'Europe/Berlin')::date)
    AND j.first_seen_at > now() - interval '14 days'
    AND j.posting_key IS NOT NULL
    AND j.posting_key NOT IN (SELECT posting_key FROM reported WHERE posting_key IS NOT NULL)
  ORDER BY j.posting_key, e.fit DESC, j.first_seen_at, j.id
)
SELECT * FROM (
  SELECT *, count(*) OVER () AS total_candidates,
         -- At most 15 title-only postings a day, so a backlog never crowds the message.
         row_number() OVER (PARTITION BY result IS NOT DISTINCT FROM 'anzeige_oeffnen'
                            ORDER BY fit DESC, first_seen_at DESC, job_id) AS class_rank
  FROM candidates
) c
WHERE result IS DISTINCT FROM 'anzeige_oeffnen' OR class_rank <= 15
ORDER BY initial_load,
         CASE result WHEN 'prueffall' THEN 1 WHEN 'anzeige_oeffnen' THEN 2 ELSE 0 END,
         fit DESC, first_seen_at DESC, job_id
LIMIT 40;
