-- Postgres node "Jobs to look up" in 13 Find Alert Postings: alert postings
-- without text (LinkedIn, StepStone, Bundesagentur, or a job board link from
-- the agent search) that the title-only scoring rated fit $3 or more without an exclusion (also "unclear" ones, which
-- keep the model's fit), first seen in the last 3 days and never looked up.
-- Not those whose employer page the agent import already tried (agent_page).
-- Best fit first, at most $2 lookups a day. None once this month's model
-- budget ($1) is used up, or once the lookups alone have cost $4 this month:
-- the rest of the budget stays for scoring.
-- $1 monthly_budget_usd, $2 posting_lookup.per_day, $3 posting_lookup.min_fit,
-- $4 posting_lookup.monthly_budget_usd (config/models.json)
WITH spent AS (
  SELECT usd FROM model_spend_this_month
), lookups_spent AS (
  SELECT COALESCE(sum(a.cost_usd), 0) AS usd
  FROM api_costs a, app_settings tz
  WHERE tz.key = 'timezone' AND a.purpose = 'posting_lookup'
    AND date_trunc('month', a.created_at AT TIME ZONE tz.value) = date_trunc('month', now() AT TIME ZONE tz.value)
), today AS (
  SELECT count(*)::integer AS n
  FROM api_costs a, app_settings tz
  WHERE tz.key = 'timezone' AND a.purpose = 'posting_lookup'
    AND (a.created_at AT TIME ZONE tz.value)::date = (now() AT TIME ZONE tz.value)::date
), candidates AS (
  SELECT j.id AS job_id, j.title, j.company, j.dedupe_key,
         row_number() OVER (ORDER BY e.fit DESC, j.first_seen_at DESC, j.id) AS rank
  FROM jobs j
  JOIN evaluations e ON e.job_id = j.id
  CROSS JOIN spent
  CROSS JOIN lookups_spent
  WHERE e.outcome IN ('model_scored', 'unclear')
    AND e.fit >= $3::integer
    AND cardinality(e.exclusions) = 0
    AND length(btrim(j.description)) < 300
    AND j.gone_at IS NULL
    AND j.dedupe_key IS NOT NULL
    AND j.first_seen_at > now() - interval '3 days'
    AND spent.usd < $1::numeric
    AND lookups_spent.usd < $4::numeric
    AND EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id
                  AND (js.source_id IN ('linkedin', 'stepstone', 'arbeitsagentur')
                       OR (js.source_id = 'agent'
                           AND NOT EXISTS (SELECT 1 FROM api_costs p WHERE p.job_id = j.id AND p.purpose = 'agent_page'))))
    AND NOT EXISTS (SELECT 1 FROM api_costs a WHERE a.job_id = j.id AND a.purpose = 'posting_lookup')
)
SELECT job_id, title, company, dedupe_key
FROM candidates
WHERE rank <= $2::integer - (SELECT n FROM today)
ORDER BY rank;
