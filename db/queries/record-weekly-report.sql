-- Postgres node "Record report" in 06 Weekly Report, after Telegram accepted it.
-- $1: week start ('YYYY-MM-DD'), $2: new jobs in that week
-- Fails if the report for that week is already recorded.
INSERT INTO notifications (kind, period_date, job_count)
VALUES ('weekly_report', $1::date, $2::integer)
RETURNING id AS notification_id;
