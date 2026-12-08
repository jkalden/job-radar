-- Postgres node "Telegram chat": the chat the bot writes to (set with set-setting.sql).
SELECT value AS chat_id FROM app_settings WHERE key = 'telegram_chat_id';
