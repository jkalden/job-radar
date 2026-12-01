-- Stores the rule outcome of one job. Runs once per item of "Apply rules".
-- $1: job id, $2: 'rules_rejected' or 'rules_passed', $3: reasons as JSON
-- A job that already has an evaluation keeps it: every job is evaluated once.
INSERT INTO evaluations (job_id, outcome, rule_reasons)
VALUES ($1::bigint, $2, $3::jsonb)
ON CONFLICT (job_id) DO NOTHING
RETURNING job_id, outcome;
