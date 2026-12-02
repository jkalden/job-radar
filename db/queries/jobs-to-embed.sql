-- Postgres node "Jobs to embed": jobs without a search entry for the current
-- embedding model. At most 1000 per run; the rest follows in the next run.
-- $1: model name, as the embedder reports it
SELECT j.id AS job_id, j.title, j.description
FROM jobs j
LEFT JOIN job_search s ON s.job_id = j.id
WHERE s.job_id IS NULL OR s.model <> $1
ORDER BY j.id
LIMIT 1000;
