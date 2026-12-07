-- Postgres node "Search due" in 11 Find Employers: one row when the weekly
-- employer search is due (none in the last 6 days) and the monthly model
-- budget is not used up. $1: monthly budget in USD (config/models.json)
SELECT round(m.usd, 4) AS spent_usd
FROM model_spend_this_month m
WHERE m.usd < $1::numeric
  AND NOT EXISTS (SELECT 1 FROM api_costs a WHERE a.purpose = 'discovery' AND a.created_at > now() - interval '6 days');
