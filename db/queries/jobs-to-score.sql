-- Jobs that passed the rules and still wait for a model. Input for "Build Haiku request".
-- $1: max jobs per run, $2: daily budget in USD (both from config/models.json)
-- Returns nothing once today's model calls have used up the budget. The check
-- runs once per run, so one run can go over the budget by at most its own cost.
WITH spent_today AS (
  SELECT COALESCE(sum(ea.cost_usd), 0) AS usd
  FROM evaluation_attempts ea, app_settings tz
  WHERE tz.key = 'timezone'
    AND (ea.created_at AT TIME ZONE tz.value)::date = (now() AT TIME ZONE tz.value)::date
)
SELECT j.id AS job_id,
       j.title,
       j.company,
       j.location,
       j.remote_model,
       j.employment_type,
       j.salary_min,
       j.salary_max,
       j.salary_currency,
       j.salary_period,
       j.description,
       (SELECT count(*)::integer FROM evaluation_attempts ea
        WHERE ea.job_id = j.id AND ea.status = 'api_error') AS previous_api_errors
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
CROSS JOIN spent_today
WHERE e.outcome = 'rules_passed'
  AND j.gone_at IS NULL
  AND spent_today.usd < $2::numeric
ORDER BY j.first_seen_at, j.id
LIMIT $1::integer;
