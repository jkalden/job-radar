-- migrate:up

-- Addendum 4, part B: a secret only the local job list knows. n8n serves the
-- page in a sandbox without a real origin, so its status requests arrive with
-- "Origin: null", as from any sandboxed frame; the page gets this value when
-- it is built and sends it back with every status change (src/lib/jobs-page.js).
-- gen_random_uuid() draws from a cryptographically strong source.
INSERT INTO app_settings (key, value)
VALUES ('status_token', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
ON CONFLICT (key) DO NOTHING;

-- migrate:down

DELETE FROM app_settings WHERE key = 'status_token';
