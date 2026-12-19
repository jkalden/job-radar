-- Postgres node "Report due" in 99 Error Report: the chat to write to, or no
-- row when the same error of the same workflow was already reported today.
-- The fetches run every two hours, so without this an expired login would
-- send eight equal messages a day.
-- $1: workflow name, $2: error message
-- report_key and report_value are saved by "Remember report" after Telegram
-- accepted the message (set-setting.sql).
WITH report AS (
  SELECT 'error_reported:' || $1::text AS key,
         (now() AT TIME ZONE tz.value)::date || ' ' || md5($2::text) AS value
  FROM app_settings tz
  WHERE tz.key = 'timezone'
)
SELECT chat.value AS chat_id, report.key AS report_key, report.value AS report_value
FROM app_settings chat, report
WHERE chat.key = 'telegram_chat_id'
  AND NOT EXISTS (SELECT 1 FROM app_settings s WHERE s.key = report.key AND s.value = report.value);
