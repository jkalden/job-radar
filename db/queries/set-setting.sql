-- Sets one setting. Used by "Remember report" in 99 Error Report and
-- "Remember connect" in 12 Fetch Alert Mails (gmail_connected_at); by hand, e.g. for
-- the Telegram chat id:
--   docker compose exec postgres psql -U <admin user> -d jobradar
--   then paste this with the values filled in.
-- $1: key, $2: value
INSERT INTO app_settings (key, value)
VALUES ($1, $2)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
RETURNING key, updated_at;
