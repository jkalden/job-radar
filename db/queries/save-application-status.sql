-- Postgres node "Save status" in 14 Jobs Page: sets the application status of
-- a posting, on the job and on every other job with the same posting_key
-- (the same posting from another source or under a title variant).
-- $1: job id, $2: status, 'offen' clears it (both checked by
-- src/nodes/status-check.js before this runs)
-- Always returns one row: how many jobs were changed (0 = unknown job id).
WITH target AS (
  SELECT COALESCE(posting_key, id::text) AS posting
  FROM jobs
  WHERE id = $1::bigint
), changed AS (
  UPDATE jobs j
  SET application_status    = NULLIF($2::text, 'offen'),
      application_status_at = CASE WHEN $2::text = 'offen' THEN NULL ELSE now() END
  FROM target
  WHERE COALESCE(j.posting_key, j.id::text) = target.posting
  RETURNING j.id
)
SELECT count(*)::integer AS updated FROM changed;
