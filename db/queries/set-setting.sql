-- Sets one setting, e.g. the Telegram chat id. Run by hand, not from a workflow:
--   docker compose exec postgres psql -U <admin user> -d jobradar
--   then paste this with the values filled in.
-- $1: key, $2: value
INSERT INTO app_settings (key, value)
VALUES ($1, $2)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
RETURNING key, updated_at;
