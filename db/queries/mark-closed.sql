-- Postgres node "Mark closed" in 15 Recheck Postings, once per closed posting.
-- $1: job id, $2: why it counts as closed (German, for the job list)
UPDATE evaluations
SET closed_at = now(),
    closed_reason = left($2, 200)
WHERE job_id = $1::bigint
  AND closed_at IS NULL
RETURNING job_id, closed_reason;
