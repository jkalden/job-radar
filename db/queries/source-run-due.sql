-- Has this source been fetched successfully today? Always returns one row.
-- Lets the catch-up on n8n start skip a source that already ran.
-- $1: source id, e.g. 'arbeitnow'
SELECT NOT EXISTS (
  SELECT 1
  FROM runs r, app_settings tz
  WHERE tz.key = 'timezone'
    AND r.source_id = $1
    AND r.status = 'success'
    AND (r.started_at AT TIME ZONE tz.value)::date = (now() AT TIME ZONE tz.value)::date
) AS due;
