-- Postgres node "Upsert job" (Execute Query), runs once per item.
-- $1: the whole unified job as JSON, or the extra item { scope_rejects: [...] }
-- with the postings the market scope dropped (saved to scope_rejects, no row back).
-- Returns job_id and is_new. All logic is in store_posting and upsert_job (see db/migrations).
SELECT job_id, is_new FROM store_posting($1::jsonb);
