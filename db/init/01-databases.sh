#!/bin/bash
# Runs once, when the Postgres data volume is first created.
# Creates two databases and three roles:
#   n8n database      owned by the n8n role (n8n manages its own tables)
#   jobradar database tables are created by migrations (superuser);
#                     the app role may read/write rows, the ro role may only read
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v n8n_db="$N8N_DB_NAME" \
  -v n8n_user="$N8N_DB_USER" \
  -v n8n_password="$N8N_DB_PASSWORD" \
  -v radar_db="$RADAR_DB_NAME" \
  -v app_user="$RADAR_APP_USER" \
  -v app_password="$RADAR_APP_PASSWORD" \
  -v ro_user="$RADAR_RO_USER" \
  -v ro_password="$RADAR_RO_PASSWORD" <<'EOSQL'
CREATE ROLE :"n8n_user" LOGIN PASSWORD :'n8n_password';
CREATE ROLE :"app_user" LOGIN PASSWORD :'app_password';
CREATE ROLE :"ro_user" LOGIN PASSWORD :'ro_password';

CREATE DATABASE :"n8n_db" OWNER :"n8n_user";
CREATE DATABASE :"radar_db";

-- By default every role may connect to every database. Lock that down so the
-- job-radar roles cannot reach n8n's stored credentials and vice versa.
REVOKE ALL ON DATABASE :"n8n_db" FROM PUBLIC;
REVOKE ALL ON DATABASE :"radar_db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"radar_db" TO :"app_user", :"ro_user";

\connect :"radar_db"

GRANT USAGE ON SCHEMA public TO :"app_user", :"ro_user";

-- Applies to every table and sequence a migration creates from now on.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_user";
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"app_user";
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO :"ro_user";
EOSQL
