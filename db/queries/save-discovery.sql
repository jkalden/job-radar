-- Postgres node "Save search cost" in 11 Find Employers.
-- $1: { model, searches, cost_usd, problems: [], found, company_ids: [] }
-- Books the cost against the monthly budget and marks the companies as searched.
WITH r AS (
  SELECT $1::jsonb AS v
), cost AS (
  INSERT INTO api_costs (purpose, model, searches, cost_usd, problems, found)
  SELECT 'discovery', v->>'model', (v->>'searches')::integer, (v->>'cost_usd')::numeric,
         jsonb_text_array(v->'problems'), (v->>'found')::integer
  FROM r
  RETURNING id
), searched AS (
  UPDATE companies SET searched_at = now()
  WHERE id IN (SELECT jsonb_array_elements_text((SELECT v FROM r)->'company_ids')::bigint)
  RETURNING id
)
SELECT (SELECT id FROM cost) AS cost_id, (SELECT count(*) FROM searched)::integer AS searched;
