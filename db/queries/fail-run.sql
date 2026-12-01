-- Marks a run as failed (used by the error workflow from stage 2 on).
-- $1: run id, $2: error message
UPDATE runs
SET status = 'failed',
    finished_at = now(),
    error = left($2, 2000)
WHERE id = $1 AND status = 'running'
RETURNING id AS run_id, status, finished_at;
