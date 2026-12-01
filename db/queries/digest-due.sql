-- Is today's morning digest still to be sent? Always returns one row.
-- Used by both triggers of the digest workflow: the schedule and the catch-up
-- on n8n start. "due" is true once the digest time has passed and nothing
-- was recorded for today.
WITH local AS (
  SELECT (now() AT TIME ZONE tz.value)::date AS today,
         (now() AT TIME ZONE tz.value)::time AS time_now,
         due_at.value::time AS digest_time
  FROM app_settings tz, app_settings due_at
  WHERE tz.key = 'timezone' AND due_at.key = 'digest_time'
)
SELECT today::text AS digest_date,
       to_char(today, 'DD.MM.YYYY') AS digest_date_label,
       time_now >= digest_time
         AND NOT EXISTS (SELECT 1 FROM notifications n
                         WHERE n.kind = 'morning_digest' AND n.period_date = today) AS due
FROM local;
