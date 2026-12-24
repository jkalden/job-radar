-- Postgres node "Drafts to write" in 09 Score Jobs, after the scoring: claims
-- the new Treffer that get a cover letter draft (function claim_drafts,
-- db/migrations/20261223100000_application_drafts.sql, which holds the rules).
-- Input for "Build draft request".
-- $1: lowest fit, $2: drafts a day, $3: monthly budget in USD (config/models.json)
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
       e.proof,
       e.gap,
       e.start_kind,
       e.start_month
FROM claim_drafts($1::integer, $2::integer, $3::numeric) AS c (job_id)
JOIN jobs j ON j.id = c.job_id
JOIN evaluations e ON e.job_id = j.id
ORDER BY e.scored_at DESC, j.id;
