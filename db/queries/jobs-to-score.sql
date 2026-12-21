-- Postgres node "Jobs to score" in 09 Score Jobs: jobs that passed the rules
-- and still wait for a model. Input for "Build Haiku request".
-- $1: max jobs per run, $2: monthly budget in USD (both from config/models.json)
-- Returns nothing once this month's model calls (scoring and the employer
-- search) have used up the budget; the
-- jobs stay 'rules_passed' and are scored when there is budget again. The check
-- runs once per run, so one run can go over the budget by at most its own cost.
-- A job whose posting was already scored under another source is skipped: the
-- same posting is never paid for twice.
WITH spent_this_month AS (
  SELECT usd FROM model_spend_this_month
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
       -- The agent search's rating, for classify.js only: it never reaches the prompt.
       j.agent_fit,
       -- A deadline without a year counts from the publication day (classify.js).
       j.posted_at,
       j.first_seen_at,
       (SELECT count(*)::integer FROM evaluation_attempts ea
        WHERE ea.job_id = j.id AND ea.status = 'api_error') AS previous_api_errors
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
CROSS JOIN spent_this_month
WHERE e.outcome = 'rules_passed'
  AND j.gone_at IS NULL
  AND spent_this_month.usd < $2::numeric
  AND NOT EXISTS (SELECT 1 FROM jobs o JOIN evaluations oe ON oe.job_id = o.id
                  WHERE o.posting_key = j.posting_key AND o.id <> j.id
                    AND oe.outcome IN ('model_scored', 'unclear'))
ORDER BY j.first_seen_at DESC, j.id
LIMIT $1::integer;
