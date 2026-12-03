-- Postgres node "Digest jobs" ("Always Output Data" on, so a day without jobs
-- still produces the "nothing new" message).
-- Candidates: passed the rules, still online, first seen within the last
-- three days, never reported. At most 30 are listed; total_candidates tells
-- the message how many there were. Until the hybrid search is measured
-- (stage 3, step 4) the order is simply newest first.
SELECT j.id AS job_id,
       j.title,
       j.company,
       j.location,
       j.remote_model,
       j.employment_type,
       j.url,
       s.name AS source_name,
       count(*) OVER () AS total_candidates
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
JOIN sources s ON s.id = j.first_source_id
WHERE e.outcome = 'rules_passed'
  AND j.gone_at IS NULL
  AND j.first_seen_at > now() - interval '3 days'
  AND NOT EXISTS (SELECT 1
                  FROM notification_jobs nj
                  JOIN notifications n ON n.id = nj.notification_id
                  WHERE nj.job_id = j.id AND n.kind = 'morning_digest')
ORDER BY j.first_seen_at DESC, j.id DESC
LIMIT 30;
