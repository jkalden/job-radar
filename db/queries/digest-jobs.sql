-- Postgres nodes "Digest jobs" ("Always Output Data" on, so a day without jobs
-- still produces a message) and "Instant jobs" in 03 Morning Digest. One query
-- for both, so they agree on what may be reported and what already was.
-- Recommendations: scored by a model with at least the fit threshold, no hard
-- criterion clearly violated, still online, its application deadline (if any)
-- not passed, seen within the last 14 days, and
-- the posting never reported before - under no source and no title variant
-- (posting_key). One row per posting; jobs from the first fetch of a newly
-- watched company come last, marked as "Erstbestand". Alert postings known
-- only by a promising title ("anzeige_oeffnen") come too, in their own
-- section, and so do postings the agent search rates 6 or more (addendum 8),
-- even when no model gave a trusted answer ("unclear"); a posting found closed
-- on its own page (15 Recheck Postings) never.
-- The instant report takes only Treffer and Prüffälle, no "Erstbestand", and
-- only postings scored since the last morning digest: that digest already had
-- every older one, so switching it on or reclassifying sends no backlog.
-- What it leaves out stays unreported and comes with the next digest. Nor
-- does it take a posting the agent search's list says was published more
-- than 7 days ago (job_sources.published_on): only the digest has it.
-- $1: fit threshold (config/criteria.json), $2: true for the instant report
WITH reported AS (
  SELECT DISTINCT j.posting_key
  FROM notification_jobs nj
  JOIN jobs j ON j.id = nj.job_id
), tz AS (
  SELECT value FROM app_settings WHERE key = 'timezone'
), candidates AS (
  SELECT DISTINCT ON (j.posting_key)
         j.id AS job_id,
         j.posting_key,
         j.title,
         j.company,
         j.location,
         j.url,
         j.first_seen_at,
         s.name AS source_name,
         e.fit,
         j.agent_fit,
         e.reason,
         e.confidence,
         e.open_points,
         CASE WHEN e.outcome = 'unclear' THEN 'anzeige_oeffnen' ELSE e.result END AS result,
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
         e.scored_at,
         (j.salary_min IS NOT NULL OR j.salary_max IS NOT NULL) AS salary_stated,
         EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.initial_load) AS initial_load
  FROM jobs j
  JOIN evaluations e ON e.job_id = j.id
  JOIN sources s ON s.id = j.first_source_id
  WHERE ((e.outcome = 'model_scored' AND (e.fit >= $1::integer OR e.result = 'anzeige_oeffnen'))
         OR (e.outcome = 'unclear' AND j.agent_fit >= 6))
    AND cardinality(e.exclusions) = 0
    AND e.closed_at IS NULL
    AND j.gone_at IS NULL
    -- A deadline that passed after scoring: no longer worth reporting (addendum 4).
    AND (e.application_deadline IS NULL OR e.application_deadline >= (now() AT TIME ZONE 'Europe/Berlin')::date)
    AND j.first_seen_at > now() - interval '14 days'
    AND j.posting_key IS NOT NULL
    AND j.posting_key NOT IN (SELECT posting_key FROM reported WHERE posting_key IS NOT NULL)
  ORDER BY j.posting_key, e.outcome = 'unclear', e.fit DESC, j.first_seen_at, j.id
)
SELECT *,
       -- A cover letter draft to link to (package H).
       EXISTS (SELECT 1 FROM application_drafts d WHERE d.posting_key = c.posting_key AND d.status = 'ready') AS has_draft
FROM (
  SELECT *, count(*) OVER () AS total_candidates,
         -- At most 15 of these a day, so a backlog never crowds the message; the agent's rating counts too.
         row_number() OVER (PARTITION BY result IS NOT DISTINCT FROM 'anzeige_oeffnen'
                            ORDER BY GREATEST(fit, agent_fit) DESC, first_seen_at DESC, job_id) AS class_rank
  FROM candidates
  WHERE NOT $2::boolean
     OR (result IS DISTINCT FROM 'anzeige_oeffnen'
         AND NOT initial_load
         -- 10 minutes: a posting scored while the digest was being sent.
         AND scored_at > (SELECT max(n.sent_at) - interval '10 minutes'
                          FROM notifications n WHERE n.kind = 'morning_digest'))
) c
-- First signal: mail arrival, publication day from the agent search's list or
-- first listing, earliest of all variants (function first_signal,
-- db/migrations/20261221120000_agent_published_day.sql).
LEFT JOIN LATERAL first_signal(c.posting_key) f ON true
CROSS JOIN LATERAL (
  SELECT round(extract(epoch FROM now() - f.signal_at) / 3600)::integer AS signal_hours,
         to_char((f.signal_at + interval '24 hours') AT TIME ZONE (SELECT value FROM tz), 'DD.MM. HH24:MI') AS apply_by,
         f.signal_at + interval '24 hours' < now() AS apply_by_passed,
         f.basis AS signal_basis
) signal
WHERE (result IS DISTINCT FROM 'anzeige_oeffnen' OR class_rank <= 15)
  AND NOT ($2::boolean AND EXISTS (
    SELECT 1 FROM jobs v JOIN job_sources js ON js.job_id = v.id
    WHERE v.posting_key = c.posting_key
      AND js.published_on::timestamp AT TIME ZONE (SELECT value FROM tz) < now() - interval '7 days'))
ORDER BY initial_load,
         CASE result WHEN 'prueffall' THEN 1 WHEN 'anzeige_oeffnen' THEN 2 ELSE 0 END,
         fit DESC, first_seen_at DESC, job_id
LIMIT 40;
