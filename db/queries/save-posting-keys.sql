-- Postgres node "Save posting keys" in 04 Process New Jobs.
-- $1: [{ job_id, posting_key }] from "Posting keys"
WITH k AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS k (job_id bigint, posting_key text)
), saved AS (
  UPDATE jobs j SET posting_key = k.posting_key FROM k WHERE j.id = k.job_id RETURNING j.id
)
SELECT count(*)::integer AS saved FROM saved;
