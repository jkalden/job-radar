-- Postgres nodes "Save Haiku attempt" and "Save Sonnet attempt", once per item.
-- $1: the `record` field of the check node, as JSON
-- Returns job_id, decision ('next_step', 'final' or 'retry_later') and whether
-- the final result was written. The IF node "Needs Sonnet?" reads `decision`.
SELECT job_id, decision, final_saved FROM record_scoring($1::jsonb);
