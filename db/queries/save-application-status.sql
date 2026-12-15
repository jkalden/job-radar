-- Postgres node "Save status" in 14 Jobs Page: sets the application status or
-- the relevance verdict of a posting, on the job and on every other job with
-- the same posting_key (the same posting from another source or under a title variant).
-- $1: job id, $2: status ('offen' clears it, '-' leaves it), $3: the page's secret,
-- $4: relevance ('ja', 'nein', 'offen' clears it, '-' leaves it)
-- (all checked for their form by src/nodes/status-check.js before this runs)
-- Always returns one row: whether the secret matched, and how many jobs were
-- changed (0 with a matching secret = unknown job id). Nothing changes without it.
WITH allowed AS (
  SELECT EXISTS (SELECT 1 FROM app_settings WHERE key = 'status_token' AND value = $3::text) AS ok
), target AS (
  SELECT COALESCE(posting_key, id::text) AS posting
  FROM jobs, allowed
  WHERE id = $1::bigint AND allowed.ok
), changed AS (
  UPDATE jobs j
  SET application_status    = CASE WHEN $2::text = '-' THEN j.application_status ELSE NULLIF($2::text, 'offen') END,
      application_status_at = CASE WHEN $2::text = '-' THEN j.application_status_at
                                   WHEN $2::text = 'offen' THEN NULL ELSE now() END,
      relevance             = CASE WHEN $4::text = '-' THEN j.relevance ELSE NULLIF($4::text, 'offen') END,
      relevance_at          = CASE WHEN $4::text = '-' THEN j.relevance_at
                                   WHEN $4::text = 'offen' THEN NULL ELSE now() END,
      -- A mark set on the page is the candidate's own: the agent list never overwrites it.
      relevance_source      = CASE WHEN $4::text = '-' THEN j.relevance_source
                                   WHEN $4::text = 'offen' THEN NULL ELSE 'jens' END
  FROM target
  WHERE COALESCE(j.posting_key, j.id::text) = target.posting
  RETURNING j.id
)
SELECT (SELECT ok FROM allowed) AS token_ok, (SELECT count(*)::integer FROM changed) AS updated;
