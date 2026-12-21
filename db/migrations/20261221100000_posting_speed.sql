-- migrate:up

-- First signal of a posting (plan addendum 8): the arrival of the alert mail
-- (stored as posted_at), else the first time a source listed the posting; the
-- earliest one of all variants (posting_key) first seen in the 14 days before
-- p_as_of. One definition for the instant report and morning digest
-- (digest-jobs.sql), the job list (jobs-page.sql) and posting_speed below.
-- basis says how the signal came about: 'mail' (mail arrival, not the
-- posting's publication), 'agent' (import of the agent search's list) or
-- 'feed' (first fetch of a feed, API or career page).
CREATE FUNCTION first_signal(p_posting_key text, p_as_of timestamptz DEFAULT now())
RETURNS TABLE (signal_at timestamptz, basis text)
LANGUAGE sql STABLE AS $$
  SELECT seen.at, seen.basis
  FROM jobs v
  JOIN job_sources js ON js.job_id = v.id
  JOIN sources s ON s.id = js.source_id
  CROSS JOIN LATERAL (SELECT CASE WHEN s.kind = 'mail' THEN COALESCE(js.posted_at, js.first_seen_at)
                                  ELSE js.first_seen_at END AS at,
                             CASE WHEN s.kind = 'mail' THEN 'mail'
                                  WHEN s.id = 'agent' THEN 'agent'
                                  ELSE 'feed' END AS basis) seen
  WHERE v.posting_key = p_posting_key
    AND v.first_seen_at > p_as_of - interval '14 days'
    AND js.first_seen_at <= p_as_of
  ORDER BY seen.at, seen.basis
  LIMIT 1
$$;

-- Reporting speed (addendum 8, package C): the one source of the numbers in
-- the weekly report and in `npm run measure`. One row per posting that was
-- first reported in the week (the earliest notification of any kind) or
-- applied for in it (application_status 'beworben'; a later status overwrites
-- its time, so those postings drop out). Weeks run Monday to Sunday in the
-- radar's time zone. No titles, companies or keys: numbers only.
CREATE FUNCTION posting_speed(p_week_start date)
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

-- migrate:down

DROP FUNCTION posting_speed(date);
DROP FUNCTION first_signal(text, timestamptz);
