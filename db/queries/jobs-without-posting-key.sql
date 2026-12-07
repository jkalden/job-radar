-- Postgres node "Jobs without posting key" in 04 Process New Jobs.
-- Jobs that have no posting key yet (src/lib/posting-key.js), at most 5000 per run.
SELECT id AS job_id, company, title
FROM jobs
WHERE posting_key IS NULL
ORDER BY id
LIMIT 5000;
