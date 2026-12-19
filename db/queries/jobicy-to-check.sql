-- Postgres node "Postings to check" in 05 Fetch Jobicy, after "Finish run".
-- Open Jobicy postings for the batch status endpoint, in groups of 100 (the
-- endpoint's limit): one row per request, ids as a comma list.
-- Postings published more than 60 days ago are no longer checked; they leave
-- the lifetime statistics as "still open when we stopped watching".
-- Once a day: no row when a check already succeeded today, although the
-- fetch runs every two hours.
WITH ended AS (
  UPDATE job_sources
  SET tracking_ended_at = now()
  WHERE source_id = 'jobicy'
    AND gone_at IS NULL
    AND tracking_ended_at IS NULL
    AND COALESCE(posted_at, first_seen_at) < now() - interval '60 days'
  RETURNING id
), open AS (
  SELECT source_job_id, row_number() OVER (ORDER BY id) - 1 AS n
  FROM job_sources
  WHERE source_id = 'jobicy'
    AND gone_at IS NULL
    AND tracking_ended_at IS NULL
    AND COALESCE(posted_at, first_seen_at) >= now() - interval '60 days'
    AND NOT EXISTS (SELECT 1 FROM job_sources c, app_settings tz
                    WHERE tz.key = 'timezone' AND c.source_id = 'jobicy'
                      AND (c.status_checked_at AT TIME ZONE tz.value)::date = (now() AT TIME ZONE tz.value)::date)
)
SELECT n / 100 AS batch,
       string_agg(source_job_id, ',' ORDER BY n) AS ids,
       count(*) AS size,
       (SELECT count(*) FROM ended) AS tracking_ended
FROM open
GROUP BY n / 100
ORDER BY batch;
