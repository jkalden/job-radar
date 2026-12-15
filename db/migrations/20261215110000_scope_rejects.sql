-- migrate:up

-- Postings the market scope drops before they become jobs (2026-12-15), so a
-- wrong drop can be measured. One row per posting and source; seen again, it
-- only gets a new last_seen_at. Never scored, never in the digest or the market
-- statistics: those read the jobs table only.
CREATE TABLE scope_rejects (
  source_id     text NOT NULL,
  source_job_id text NOT NULL,
  title         text NOT NULL,
  company       text,
  url           text,
  reason        text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, source_job_id)
);
CREATE INDEX scope_rejects_first_seen_idx ON scope_rejects (first_seen_at);

-- "Upsert job" gets either one unified job or the extra item
-- { scope_rejects: [...] } of a fetch (src/lib/scope.js). The rejects return no row.
CREATE FUNCTION store_posting(p jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
LANGUAGE plpgsql AS $$
BEGIN
  IF p ? 'scope_rejects' THEN
    INSERT INTO scope_rejects AS s (source_id, source_job_id, title, company, url, reason)
    SELECT DISTINCT ON (r->>'source', r->>'source_job_id')
           r->>'source', r->>'source_job_id', left(COALESCE(r->>'title', ''), 500),
           left(r->>'company', 300), left(r->>'url', 2000), left(COALESCE(r->>'reason', ''), 200)
    FROM jsonb_array_elements(p->'scope_rejects') AS r
    WHERE r->>'source' IS NOT NULL AND r->>'source_job_id' IS NOT NULL
    ON CONFLICT (source_id, source_job_id) DO UPDATE
      SET last_seen_at = now(), reason = EXCLUDED.reason, title = EXCLUDED.title;
    RETURN;
  END IF;
  RETURN QUERY SELECT u.job_id, u.is_new FROM upsert_job(p) AS u;
END;
$$;

-- migrate:down

DROP FUNCTION store_posting(jsonb);
DROP TABLE scope_rejects;
