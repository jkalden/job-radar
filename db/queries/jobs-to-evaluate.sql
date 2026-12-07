-- Jobs that have not been evaluated yet. Input for the "Apply rules" Code node.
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
       j.tags
FROM jobs j
WHERE NOT EXISTS (SELECT 1 FROM evaluations e WHERE e.job_id = j.id)
ORDER BY j.id;
