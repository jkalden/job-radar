-- Postgres node "Fetch missed?" after the "Instance started" trigger.
-- Returns one row when a fetch of this source was missed, no row otherwise,
-- so the workflow simply ends when nothing is to be done.
-- Missed means: the first fetch time of the day has passed, the last
-- successful run is older than the cycle (or not from today), and no run of
-- this source started within the last hour (one may still be going).
-- $1: source id, e.g. 'arbeitnow'
-- $2: the cycle, '2 hours' or '1 day'. 05 Fetch Jobicy also asks before a
--     scheduled run, with '1 hour': its terms allow one pass an hour, and a
--     catch-up may have just run.
WITH settings AS (
  SELECT tz.value AS tz, ft.value::time AS fetch_time
  FROM app_settings tz, app_settings ft
  WHERE tz.key = 'timezone' AND ft.key = 'fetch_time'
)
SELECT $1::text AS source_id
FROM settings s
WHERE (now() AT TIME ZONE s.tz)::time >= s.fetch_time
  AND NOT EXISTS (
    SELECT 1 FROM runs r
    WHERE r.source_id = $1
      AND r.status = 'success'
      AND r.started_at > now() - $2::interval
      AND (r.started_at AT TIME ZONE s.tz)::date = (now() AT TIME ZONE s.tz)::date
  )
  AND NOT EXISTS (
    SELECT 1 FROM runs r
    WHERE r.source_id = $1
      AND r.started_at > now() - interval '1 hour'
  );
