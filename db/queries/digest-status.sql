-- Postgres node "Radar status" in 03 Morning Digest: one row that tells the
-- digest whether "no new jobs" can be trusted.
--   sources  every source the radar expects daily: ok when its last run
--            succeeded within 26 hours; else the last success and last error.
--            A source not expected daily (the agent search's import) only
--            when its last run failed within 26 hours.
--   feeds    company feeds of the watchlist that failed on their last attempt
--   mails    alert mails of the last 26 hours the radar could not read (format
--            changed, unknown sender), by provider
--   budget   model spend this month (scoring and employer search)
--   waiting  jobs that passed the rules and still wait for a model
--   instant  postings reported instantly since the last digest
-- $1: monthly budget in USD (config/models.json)
WITH tz AS (
  SELECT value FROM app_settings WHERE key = 'timezone'
), src AS (
  SELECT s.id, s.name, s.expected,
         (SELECT max(r.finished_at) FROM runs r WHERE r.source_id = s.id AND r.status = 'success') AS last_success,
         (SELECT r.status FROM runs r WHERE r.source_id = s.id ORDER BY r.started_at DESC LIMIT 1) AS last_status,
         (SELECT left(r.error, 140) FROM runs r WHERE r.source_id = s.id AND r.status = 'failed'
          ORDER BY r.started_at DESC LIMIT 1) AS last_error
  FROM sources s
)
SELECT
  (SELECT COALESCE(json_agg(json_build_object(
            'name', src.name,
            'ok', COALESCE(src.last_success > now() - interval '26 hours' AND src.last_status <> 'failed', false),
            'last_success', to_char(src.last_success AT TIME ZONE (SELECT value FROM tz), 'DD.MM. HH24:MI'),
            'error', CASE WHEN src.last_status = 'failed' THEN src.last_error END)
          ORDER BY src.name), '[]')
   FROM src
   WHERE src.expected
      OR (src.last_status = 'failed'
          AND (SELECT max(r.finished_at) FROM runs r WHERE r.source_id = src.id) > now() - interval '26 hours')) AS sources,
  (SELECT json_build_object(
            'active', count(*),
            'failed', COALESCE(json_agg(c.name ORDER BY c.name) FILTER (WHERE c.last_error IS NOT NULL), '[]'))
   FROM companies c WHERE c.status = 'active') AS feeds,
  (SELECT json_build_object(
            'unreadable', count(*),
            'providers', COALESCE(json_agg(DISTINCT COALESCE(m.provider, 'unbekannt')), '[]'))
   FROM mail_messages m
   WHERE m.processed_at > now() - interval '26 hours' AND cardinality(m.problems) > 0) AS mails,
  (SELECT json_build_object('spent_usd', round(usd, 2), 'budget_usd', $1::numeric, 'exhausted', usd >= $1::numeric)
   FROM model_spend_this_month) AS budget,
  (SELECT count(*)::integer
   FROM jobs j JOIN evaluations e ON e.job_id = j.id
   WHERE e.outcome = 'rules_passed' AND j.gone_at IS NULL AND j.first_seen_at > now() - interval '14 days'
     -- a duplicate of a posting already scored is never scored again (jobs-to-score.sql)
     AND NOT EXISTS (SELECT 1 FROM jobs o JOIN evaluations oe ON oe.job_id = o.id
                     WHERE o.posting_key = j.posting_key AND o.id <> j.id
                       AND oe.outcome IN ('model_scored', 'unclear'))) AS waiting,
  (SELECT COALESCE(sum(n.job_count), 0)::integer
   FROM notifications n
   WHERE n.kind = 'instant_report'
     AND n.sent_at > (SELECT max(d.sent_at) FROM notifications d WHERE d.kind = 'morning_digest')) AS instant;
