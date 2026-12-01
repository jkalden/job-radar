-- Records that the morning digest went out, with the jobs it contained.
-- Run after Telegram accepted the message(s).
-- $1: digest date ('YYYY-MM-DD', from digest-due.sql), $2: job ids as JSON array, may be []
-- Fails if a digest for that day is already recorded.
WITH digest AS (
  INSERT INTO notifications (kind, period_date, job_count)
  VALUES ('morning_digest', $1::date, jsonb_array_length($2::jsonb))
  RETURNING id
), linked AS (
  INSERT INTO notification_jobs (notification_id, job_id)
  SELECT digest.id, ids.value::bigint
  FROM digest, jsonb_array_elements_text($2::jsonb) AS ids (value)
  RETURNING job_id
)
SELECT (SELECT id FROM digest) AS notification_id,
       (SELECT count(*)::integer FROM linked) AS job_count;
