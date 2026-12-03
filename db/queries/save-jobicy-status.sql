-- Postgres node "Save statuses" in 05 Fetch Jobicy.
-- $1: [{ id, status }] from "Read statuses" (status: active | closed | unknown)
-- A closed posting gets gone_at = now (resolution: one day, the check runs
-- daily). A job counts as gone once none of its sources lists it as open.
WITH s AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS s (id text, status text)
), checked AS (
  UPDATE job_sources js
  SET status_checked_at = now(),
      gone_at = CASE WHEN s.status = 'closed' THEN now() END
  FROM s
  WHERE js.source_id = 'jobicy' AND js.source_job_id = s.id AND js.gone_at IS NULL
  RETURNING js.id, js.job_id, s.status
), jobs_gone AS (
  UPDATE jobs j
  SET gone_at = now()
  WHERE j.gone_at IS NULL
    AND j.id IN (SELECT job_id FROM checked WHERE status = 'closed')
    -- the UPDATE above is not visible here yet, so the rows it just closed are excluded by id
    AND NOT EXISTS (SELECT 1 FROM job_sources o
                    WHERE o.job_id = j.id AND o.gone_at IS NULL
                      AND o.id NOT IN (SELECT id FROM checked WHERE status = 'closed'))
  RETURNING j.id
)
SELECT count(*) FILTER (WHERE status = 'active') AS active,
       count(*) FILTER (WHERE status = 'closed') AS closed,
       count(*) FILTER (WHERE status = 'unknown') AS unknown,
       (SELECT count(*) FROM jobs_gone) AS jobs_gone
FROM checked;
