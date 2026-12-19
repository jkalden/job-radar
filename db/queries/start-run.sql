-- Postgres node "Start run" (Execute Query), first step of a source workflow.
-- $1: source id, e.g. 'arbeitnow'
-- $2: n8n execution id ({{ $execution.id }}), lets the error workflow find this run
--
-- A run of the same source that is still "running" after an hour never
-- finished (n8n stopped, or the workflow ended without "Finish run").
-- It is closed as failed first, so no run stays "running" forever.
-- days_since_success: whole days since the last successful run of this source
-- (1 when it ran yesterday, null when never); fetches use it to reach further
-- back after the computer was off (2026-12-15).
-- hours_since_success: the same in hours, not rounded; 01 Fetch Arbeitnow
-- reads fewer pages when the last round was only just before.
WITH stale AS (
  UPDATE runs
  SET status = 'failed',
      finished_at = now(),
      error = 'never finished'
  WHERE source_id = $1
    AND status = 'running'
    AND started_at < now() - interval '1 hour'
)
INSERT INTO runs (source_id, n8n_execution_id) VALUES ($1, $2)
RETURNING id AS run_id, started_at,
  (SELECT ceil(extract(epoch FROM now() - max(r.started_at)) / 86400)::integer
   FROM runs r WHERE r.source_id = $1 AND r.status = 'success') AS days_since_success,
  (SELECT (extract(epoch FROM now() - max(r.started_at)) / 3600)::float8
   FROM runs r WHERE r.source_id = $1 AND r.status = 'success') AS hours_since_success;
