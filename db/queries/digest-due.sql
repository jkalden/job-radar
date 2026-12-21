-- Postgres node "Digest due", first step of 03 Morning Digest (schedule and
-- catch-up on n8n start). Returns one row when today's digest is still to be
-- sent: the digest time has passed and nothing is recorded for today.
-- Returns no row otherwise, so the workflow simply ends. The hourly trigger
-- makes a failed delivery try again the next hour. Within 45 minutes of an
-- n8n start (remember-start.sql) the digest waits for the catch-up run, which
-- comes after 40, so the two never send at the same time.
-- $1: true in that catch-up run
WITH local AS (
  SELECT (now() AT TIME ZONE tz.value)::date AS today,
         (now() AT TIME ZONE tz.value)::time AS time_now,
         due_at.value::time AS digest_time
  FROM app_settings tz, app_settings due_at
  WHERE tz.key = 'timezone' AND due_at.key = 'digest_time'
)
SELECT today::text AS digest_date,
       to_char(today, 'DD.MM.YYYY') AS digest_date_label,
       -- More than 50 minutes after the planned time: the computer was off or a
       -- delivery failed; the digest says so.
       CASE WHEN time_now > digest_time + interval '50 minutes' THEN to_char(digest_time, 'HH24:MI') END AS late_since
FROM local
WHERE time_now >= digest_time
  AND NOT EXISTS (SELECT 1 FROM notifications n
                  WHERE n.kind = 'morning_digest' AND n.period_date = today)
  AND ($1::boolean
       OR NOT EXISTS (SELECT 1 FROM app_settings s
                      WHERE s.key = 'instance_started_at'
                        AND s.value::timestamptz > now() - interval '45 minutes'));
