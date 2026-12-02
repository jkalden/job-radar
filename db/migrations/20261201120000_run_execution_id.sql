-- migrate:up

-- The n8n execution that ran this source fetch. The error workflow receives
-- the execution id from the Error Trigger and uses it to mark exactly this
-- run as failed.
ALTER TABLE runs ADD COLUMN n8n_execution_id text;

CREATE INDEX runs_execution_idx ON runs (n8n_execution_id) WHERE status = 'running';

-- migrate:down

DROP INDEX runs_execution_idx;
ALTER TABLE runs DROP COLUMN n8n_execution_id;
