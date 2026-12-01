-- Postgres node "Start run" (Execute Query), first step of a source workflow.
-- $1: source id, e.g. 'arbeitnow'
INSERT INTO runs (source_id) VALUES ($1)
RETURNING id AS run_id, started_at;
