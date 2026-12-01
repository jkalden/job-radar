-- Jobs for the morning digest from stage 3 on: replaces digest-jobs.sql.
-- Scored by a model with at least the fit threshold, still online, never reported.
-- $1: fit threshold (config/criteria.json)
-- Best fit first, at most 30 per day; the rest follows the next morning.
SELECT j.id AS job_id,
       j.title,
       j.company,
       j.location,
       -- The model read the whole text; the source label is the fallback.
       CASE e.remote_share
         WHEN 'full_remote' THEN 'remote'
         WHEN 'mostly_remote' THEN 'remote'
         WHEN 'hybrid' THEN 'hybrid'
         WHEN 'onsite' THEN 'onsite'
         ELSE j.remote_model
       END AS remote_model,
       j.employment_type,
       j.url,
       e.fit,
       e.reason
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
WHERE e.outcome = 'model_scored'
  AND e.fit >= $1::integer
  AND j.gone_at IS NULL
  AND NOT EXISTS (SELECT 1
                  FROM notification_jobs nj
                  JOIN notifications n ON n.id = nj.notification_id
                  WHERE nj.job_id = j.id AND n.kind = 'morning_digest')
ORDER BY e.fit DESC, j.first_seen_at, j.id
LIMIT 30;
