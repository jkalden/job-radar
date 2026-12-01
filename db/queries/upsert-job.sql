-- Postgres node "Upsert job" (Execute Query), runs once per item.
-- $1: the whole unified job as JSON.
-- Returns job_id and is_new. All logic is in the upsert_job function (see db/migrations).
SELECT job_id, is_new FROM upsert_job($1::jsonb);
