-- Postgres node "Jobs to tag" in 04 Process New Jobs: jobs without skill tags
-- for the current dictionary. At most 3000 per run; the rest follows next run.
-- $1: dictionary version from "Skills version" (src/lib/skills.js)
SELECT j.id AS job_id, j.title, j.tags, j.description
FROM jobs j
WHERE j.skills_version IS DISTINCT FROM $1
ORDER BY j.id
LIMIT 3000;
