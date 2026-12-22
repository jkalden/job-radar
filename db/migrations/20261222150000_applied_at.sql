-- migrate:up

-- Package G (2026-12-22): when a posting was applied for, kept when a later
-- status ('gespraech', ...) overwrites application_status_at. Set and cleared
-- only by db/queries/save-application-status.sql, which holds the rule.
ALTER TABLE jobs
  ADD COLUMN applied_at timestamptz,
  ADD CONSTRAINT jobs_applied_at_check CHECK (applied_at IS NULL OR application_status IS NOT NULL);

UPDATE jobs SET applied_at = application_status_at WHERE application_status = 'beworben';

-- Unchanged except for "applied": the fixed time instead of the status's own.
CREATE OR REPLACE FUNCTION posting_speed(p_week_start date)
RETURNS TABLE (signal_basis text, report_kind text, hours_to_report numeric, hours_to_apply numeric,
               reported_in_week boolean, applied_in_week boolean)
LANGUAGE sql STABLE AS $$
  WITH bounds AS (
    SELECT p_week_start::timestamp AT TIME ZONE tz.value AS since,
           (p_week_start + 7)::timestamp AT TIME ZONE tz.value AS until
    FROM app_settings tz WHERE tz.key = 'timezone'
  ), reported AS (
    SELECT DISTINCT ON (j.posting_key) j.posting_key, n.sent_at, n.kind
    FROM notification_jobs nj
    JOIN notifications n ON n.id = nj.notification_id
    JOIN jobs j ON j.id = nj.job_id
    WHERE j.posting_key IS NOT NULL
    ORDER BY j.posting_key, n.sent_at, n.id
  ), applied AS (
    SELECT posting_key, min(applied_at) AS applied_at
    FROM jobs
    WHERE applied_at IS NOT NULL AND posting_key IS NOT NULL
    GROUP BY posting_key
  ), postings AS (
    SELECT COALESCE(r.posting_key, a.posting_key) AS posting_key, r.sent_at AS reported_at, r.kind, a.applied_at,
           r.sent_at >= b.since AND r.sent_at < b.until AS reported_in_week,
           a.applied_at >= b.since AND a.applied_at < b.until AS applied_in_week
    FROM reported r FULL JOIN applied a ON a.posting_key = r.posting_key
    CROSS JOIN bounds b
  )
  SELECT f.basis, p.kind,
         round(extract(epoch FROM p.reported_at - f.signal_at) / 3600, 1),
         round(extract(epoch FROM p.applied_at - f.signal_at) / 3600, 1),
         COALESCE(p.reported_in_week, false), COALESCE(p.applied_in_week, false)
  FROM postings p
  LEFT JOIN LATERAL first_signal(p.posting_key, COALESCE(p.reported_at, p.applied_at)) f ON true
  WHERE p.reported_in_week OR p.applied_in_week
$$;

-- migrate:down

CREATE OR REPLACE FUNCTION posting_speed(p_week_start date)
RETURNS TABLE (signal_basis text, report_kind text, hours_to_report numeric, hours_to_apply numeric,
               reported_in_week boolean, applied_in_week boolean)
LANGUAGE sql STABLE AS $$
  WITH bounds AS (
    SELECT p_week_start::timestamp AT TIME ZONE tz.value AS since,
           (p_week_start + 7)::timestamp AT TIME ZONE tz.value AS until
    FROM app_settings tz WHERE tz.key = 'timezone'
  ), reported AS (
    SELECT DISTINCT ON (j.posting_key) j.posting_key, n.sent_at, n.kind
    FROM notification_jobs nj
    JOIN notifications n ON n.id = nj.notification_id
    JOIN jobs j ON j.id = nj.job_id
    WHERE j.posting_key IS NOT NULL
    ORDER BY j.posting_key, n.sent_at, n.id
  ), applied AS (
    SELECT posting_key, min(application_status_at) AS applied_at
    FROM jobs
    WHERE application_status = 'beworben' AND posting_key IS NOT NULL
    GROUP BY posting_key
  ), postings AS (
    SELECT COALESCE(r.posting_key, a.posting_key) AS posting_key, r.sent_at AS reported_at, r.kind, a.applied_at,
           r.sent_at >= b.since AND r.sent_at < b.until AS reported_in_week,
           a.applied_at >= b.since AND a.applied_at < b.until AS applied_in_week
    FROM reported r FULL JOIN applied a ON a.posting_key = r.posting_key
    CROSS JOIN bounds b
  )
  SELECT f.basis, p.kind,
         round(extract(epoch FROM p.reported_at - f.signal_at) / 3600, 1),
         round(extract(epoch FROM p.applied_at - f.signal_at) / 3600, 1),
         COALESCE(p.reported_in_week, false), COALESCE(p.applied_in_week, false)
  FROM postings p
  LEFT JOIN LATERAL first_signal(p.posting_key, COALESCE(p.reported_at, p.applied_at)) f ON true
  WHERE p.reported_in_week OR p.applied_in_week
$$;

ALTER TABLE jobs
  DROP CONSTRAINT jobs_applied_at_check,
  DROP COLUMN applied_at;
