-- Postgres node "Save draft" in 09 Score Jobs, once per item.
-- $1: the `record` of "Check draft": { job_id, status, draft, model, cost_usd, problems }
-- Books the cost, also of an answer that could not be used.
WITH r AS (
  SELECT $1::jsonb AS v
), saved AS (
  UPDATE application_drafts d
  SET status = v->>'status', draft = NULLIF(v->'draft', 'null'::jsonb)
  FROM r
  WHERE d.job_id = (v->>'job_id')::bigint AND d.status = 'writing'
  RETURNING d.status
)
INSERT INTO api_costs (purpose, model, cost_usd, problems, found, job_id)
SELECT 'application_draft', v->>'model', COALESCE((v->>'cost_usd')::numeric, 0),
       jsonb_text_array(v->'problems'), (SELECT count(*) FROM saved WHERE status = 'ready'), (v->>'job_id')::bigint
FROM r
RETURNING job_id, found;
