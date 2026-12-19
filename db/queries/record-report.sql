-- Postgres nodes "Record digest" and "Record instant" in 03 Morning Digest:
-- records that a message went out, with the jobs it contained.
-- Run after Telegram accepted the message(s).
-- $1: 'morning_digest' or 'instant_report'
-- $2: local date ('YYYY-MM-DD', from digest-due.sql or instant-due.sql)
-- $3: job ids as JSON array, may be []
-- Fails if a digest for that day is already recorded.
WITH report AS (
  INSERT INTO notifications (kind, period_date, job_count)
  VALUES ($1::text, $2::date, jsonb_array_length($3::jsonb))
  RETURNING id
), linked AS (
  INSERT INTO notification_jobs (notification_id, job_id)
  SELECT report.id, ids.value::bigint
  FROM report, jsonb_array_elements_text($3::jsonb) AS ids (value)
  RETURNING job_id
)
SELECT (SELECT id FROM report) AS notification_id,
       (SELECT count(*)::integer FROM linked) AS job_count;
