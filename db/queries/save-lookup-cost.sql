-- Postgres node "Save lookup cost" in 13 Find Alert Postings, once per job.
-- $1: { job_id, model, searches, cost_usd, problems: [], found, url }
-- Books the cost against the monthly budget; the row also marks the job as
-- looked up. Returns the link still to be checked (url may be null).
WITH r AS (
  SELECT $1::jsonb AS v
)
INSERT INTO api_costs (purpose, model, searches, cost_usd, problems, found, job_id)
SELECT 'posting_lookup', v->>'model', (v->>'searches')::integer, (v->>'cost_usd')::numeric,
       jsonb_text_array(v->'problems'), (v->>'found')::integer, (v->>'job_id')::bigint
FROM r
RETURNING job_id, (SELECT v->>'url' FROM r) AS url;
