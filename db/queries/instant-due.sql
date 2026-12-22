-- Postgres node "Instant due" in 03 Morning Digest, after the digest branch of
-- the same run. Returns one row when an instant report may go out: from 07 to
-- 22 o'clock (the postings of the 21:00 round are scored by 21:50), and never while today's digest is still to be sent (it lists
-- the same postings). What is new is decided in digest-jobs.sql.
-- $1: true in the catch-up run after an n8n start, see digest-due.sql
WITH local AS (
  SELECT (now() AT TIME ZONE tz.value)::date AS today,
         (now() AT TIME ZONE tz.value)::time AS time_now,
         due_at.value::time AS digest_time
  FROM app_settings tz, app_settings due_at
  WHERE tz.key = 'timezone' AND due_at.key = 'digest_time'
)
SELECT today::text AS report_date
FROM local
WHERE extract(hour FROM time_now) BETWEEN 7 AND 22
  AND (time_now < digest_time
       OR EXISTS (SELECT 1 FROM notifications n
                  WHERE n.kind = 'morning_digest' AND n.period_date = today))
  AND ($1::boolean
       OR NOT EXISTS (SELECT 1 FROM app_settings s
                      WHERE s.key = 'instance_started_at'
                        AND s.value::timestamptz > now() - interval '45 minutes'));
