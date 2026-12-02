-- Postgres node "Start run" (Execute Query), first step of a source workflow.
-- $1: source id, e.g. 'arbeitnow'
-- $2: n8n execution id ({{ $execution.id }}), lets the error workflow find this run
--
-- A run of the same source that is still "running" after an hour never
-- finished (n8n stopped, or the workflow ended without "Finish run").
-- It is closed as failed first, so no run stays "running" forever.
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
RETURNING id AS run_id, started_at;
