-- Postgres node "Mark run failed" in the error workflow (99 Error Report).
-- $1: n8n execution id ({{ $('Error Trigger').first().json.execution.id }})
-- $2: error message
-- Returns no row when the failed workflow is not a source fetch, or failed
-- before "Start run": then there is nothing to mark.
UPDATE runs
SET status = 'failed',
    finished_at = now(),
    error = left($2, 2000)
WHERE n8n_execution_id = $1::text
  AND status = 'running'
RETURNING id AS run_id, source_id, status;
