-- Postgres node "Finish run" (Execute Query), last step of a source workflow.
-- $1: run id, $2: postings fetched, $3: postings inside the market scope, $4: new jobs
UPDATE runs
SET status = 'success', finished_at = now(),
    items_fetched = $2, items_in_scope = $3, jobs_new = $4
WHERE id = $1 AND status = 'running'
RETURNING id AS run_id, status, items_fetched, items_in_scope, jobs_new;
