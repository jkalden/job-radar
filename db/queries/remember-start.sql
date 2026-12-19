-- Postgres node "Remember start" in 03 Morning Digest, right after n8n starts.
-- digest-due.sql and instant-due.sql hold the hourly check back for 45 minutes
-- after this, so the catch-up run (40 minutes after the start) sends the
-- digest or the instant report once the fetches, rules and scoring are done.
INSERT INTO app_settings (key, value, updated_at)
VALUES ('instance_started_at', now()::text, now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at
RETURNING value AS started_at;
