-- Postgres node "Report due", first step of 06 Weekly Report (schedule and
-- catch-up on n8n start). Returns one row when last week's report is still to
-- be sent: it is Monday after the report time or later in the week, the week
-- lies inside the market statistics, and nothing is recorded for it.
-- A week that was missed entirely is not sent afterwards.
WITH local AS (
  SELECT now() AT TIME ZONE tz.value AS local_now,
         due.value::time AS report_time,
         start.value::date AS market_start
  FROM app_settings tz, app_settings due, app_settings start
  WHERE tz.key = 'timezone' AND due.key = 'weekly_report_time' AND start.key = 'market_start'
), report AS (
  SELECT date_trunc('week', local_now)::date - 7 AS week_start, local_now, report_time, market_start
  FROM local
)
SELECT week_start::text AS week_start
FROM report
WHERE (local_now::date > week_start + 7 OR local_now::time >= report_time)
  AND week_start >= market_start
  AND NOT EXISTS (SELECT 1 FROM notifications n
                  WHERE n.kind = 'weekly_report' AND n.period_date = week_start);
