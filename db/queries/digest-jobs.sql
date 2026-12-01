-- Jobs for the morning digest: passed the rules, still online, never reported.
-- Oldest first, at most 30 per day; the rest follows the next morning.
SELECT j.id AS job_id,
       j.title,
       j.company,
       j.location,
       j.remote_model,
       j.employment_type,
       j.url
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
WHERE e.outcome = 'rules_passed'
  AND j.gone_at IS NULL
  AND NOT EXISTS (SELECT 1
                  FROM notification_jobs nj
                  JOIN notifications n ON n.id = nj.notification_id
                  WHERE nj.job_id = j.id AND n.kind = 'morning_digest')
ORDER BY j.first_seen_at, j.id
LIMIT 30;
