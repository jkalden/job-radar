-- migrate:up

-- Local time of the daily source fetch. The schedule trigger runs at this
-- time; the catch-up on n8n start uses it to decide whether a fetch was missed.
INSERT INTO app_settings (key, value)
VALUES ('fetch_time', '07:00')
ON CONFLICT (key) DO NOTHING;

-- migrate:down

DELETE FROM app_settings WHERE key = 'fetch_time';
