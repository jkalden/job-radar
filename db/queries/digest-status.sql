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
--   gmail    when the Gmail access expires, 7 days after the last connect (the
--            Google app is in "Testing"): due 'today' or 'tomorrow'; due
--            'unknown' in one digest only, when mails still arrive but nobody
--            knows since when; else due is null. The connect is the last run of
--            12 by hand (gmail_connected_at), or the first success after an
--            expired access, whichever is known since the last expiry.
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
), gmail_expired AS (
  SELECT max(finished_at) AS at FROM runs
  WHERE source_id = 'gmail' AND status = 'failed' AND error ~* 'needs to be reconnected|invalid_grant'
), gmail_expiry AS (
  SELECT COALESCE(
    (SELECT s.value::timestamptz FROM app_settings s
     WHERE s.key = 'gmail_connected_at' AND s.value::timestamptz > COALESCE(x.at, '-infinity')),
    (SELECT min(r.finished_at) FROM runs r
     WHERE r.source_id = 'gmail' AND r.status = 'success' AND r.finished_at > x.at)) + interval '7 days' AS at
  FROM gmail_expired x
), gmail_unexplained AS (
  -- Mails read after the expiry: reconnected without a run of 12 by hand. The
  -- hour: an access token fetched just before the expiry still works that long.
  SELECT min(r.finished_at) AS at FROM runs r, gmail_expiry x
  WHERE r.source_id = 'gmail' AND r.status = 'success'
    AND r.finished_at > COALESCE(x.at + interval '1 hour', '-infinity')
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
     AND n.sent_at > (SELECT max(d.sent_at) FROM notifications d WHERE d.kind = 'morning_digest')) AS instant,
  (SELECT json_build_object(
            'due', CASE
              WHEN u.at IS NOT NULL THEN
                CASE WHEN NOT EXISTS (SELECT 1 FROM notifications d
                                      WHERE d.kind = 'morning_digest' AND d.sent_at > u.at) THEN 'unknown' END
              WHEN (x.at AT TIME ZONE tz.value)::date = (now() AT TIME ZONE tz.value)::date THEN 'today'
              WHEN (x.at AT TIME ZONE tz.value)::date = (now() AT TIME ZONE tz.value)::date + 1 THEN 'tomorrow' END,
            'expires', to_char(x.at AT TIME ZONE tz.value, 'DD.MM. "gegen" HH24:MI'))
   FROM gmail_expiry x, gmail_unexplained u, tz) AS gmail;
