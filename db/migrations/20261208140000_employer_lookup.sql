-- migrate:up

-- Alert postings without text, looked up on the employer's own site (13 Find
-- Alert Postings). The found page is its own source; it carries no gone signal.
INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats, remove_expired, expected)
VALUES ('lookup', 'Arbeitgeberseite', 'api', 'none', NULL, false, false, false)
ON CONFLICT (id) DO NOTHING;

-- One api_costs row per looked-up job: the cost goes against the monthly
-- budget, and the row keeps a job from being searched twice.
ALTER TABLE api_costs DROP CONSTRAINT api_costs_purpose_check;
ALTER TABLE api_costs ADD CONSTRAINT api_costs_purpose_check CHECK (purpose IN ('discovery', 'posting_lookup'));
ALTER TABLE api_costs ADD COLUMN job_id bigint REFERENCES jobs (id) ON DELETE SET NULL;
CREATE INDEX api_costs_job_id_idx ON api_costs (job_id) WHERE job_id IS NOT NULL;

-- New in upsert_job: a known job whose text is missing (an alert posting,
-- under 300 characters like THIN_DESCRIPTION_CHARS in src/lib/scoring.js)
-- takes the text of another source with the same posting, fills its unknown
-- fields, and is checked and scored again (rule "score once" dropped on 2026-12-08).
CREATE OR REPLACE FUNCTION upsert_job(job jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
LANGUAGE plpgsql AS $$
DECLARE
  v_job_id bigint;
  v_is_new boolean := false;
BEGIN
  SELECT js.job_id INTO v_job_id
  FROM job_sources js
  WHERE js.source_id = job->>'source'
    AND js.source_job_id = job->>'source_job_id';

  IF v_job_id IS NULL THEN
    INSERT INTO jobs (dedupe_key, company, title, location, remote_model, employment_type,
                      salary_min, salary_max, salary_currency, salary_period,
                      url, description, tags, scope_keywords, posted_at, first_source_id)
    VALUES (job->>'dedupe_key',
            job->>'company',
            job->>'title',
            job->>'location',
            COALESCE(job->>'remote_model', 'unknown'),
            COALESCE(job->>'employment_type', 'unknown'),
            (job->>'salary_min')::integer,
            (job->>'salary_max')::integer,
            job->>'salary_currency',
            job->>'salary_period',
            job->>'url',
            COALESCE(job->>'description', ''),
            jsonb_text_array(job->'tags'),
            jsonb_text_array(job->'scope_keywords'),
            (job->>'posted_at')::timestamptz,
            job->>'source')
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id INTO v_job_id;

    IF v_job_id IS NOT NULL THEN
      v_is_new := true;
    ELSE
      SELECT j.id INTO v_job_id FROM jobs j WHERE j.dedupe_key = job->>'dedupe_key';
    END IF;
  END IF;

  IF NOT v_is_new THEN
    UPDATE jobs j SET last_seen_at = now(), gone_at = NULL WHERE j.id = v_job_id;

    IF length(btrim(COALESCE(job->>'description', ''))) >= 300 THEN
      UPDATE jobs j
      SET description = job->>'description',
          location = COALESCE(NULLIF(j.location, ''), job->>'location'),
          remote_model = CASE WHEN j.remote_model = 'unknown' THEN COALESCE(job->>'remote_model', 'unknown') ELSE j.remote_model END,
          employment_type = CASE WHEN j.employment_type = 'unknown' THEN COALESCE(job->>'employment_type', 'unknown') ELSE j.employment_type END,
          salary_min = CASE WHEN j.salary_max IS NULL AND j.salary_min IS NULL THEN (job->>'salary_min')::integer ELSE j.salary_min END,
          salary_max = CASE WHEN j.salary_max IS NULL AND j.salary_min IS NULL THEN (job->>'salary_max')::integer ELSE j.salary_max END,
          salary_currency = CASE WHEN j.salary_max IS NULL AND j.salary_min IS NULL THEN job->>'salary_currency' ELSE j.salary_currency END,
          salary_period = CASE WHEN j.salary_max IS NULL AND j.salary_min IS NULL THEN job->>'salary_period' ELSE j.salary_period END,
          tags = COALESCE((SELECT array_agg(DISTINCT t) FROM unnest(j.tags || jsonb_text_array(job->'tags')) AS t), '{}')
      WHERE j.id = v_job_id AND length(btrim(j.description)) < 300;

      IF FOUND THEN
        DELETE FROM evaluations e WHERE e.job_id = v_job_id;
        DELETE FROM job_search s WHERE s.job_id = v_job_id;
      END IF;
    END IF;
  END IF;

  INSERT INTO job_sources (job_id, source_id, source_job_id, url, posted_at, expires_at, initial_load)
  VALUES (v_job_id, job->>'source', job->>'source_job_id', job->>'url', (job->>'posted_at')::timestamptz,
          (job->>'expires_at')::timestamptz, COALESCE((job->>'initial_load')::boolean, false))
  ON CONFLICT (source_id, source_job_id) DO UPDATE
    SET last_seen_at = now(),
        gone_at = NULL,
        tracking_ended_at = NULL,
        url = EXCLUDED.url,
        posted_at = COALESCE(job_sources.posted_at, EXCLUDED.posted_at),
        expires_at = EXCLUDED.expires_at,
        missing_count = 0;

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;

-- migrate:down

CREATE OR REPLACE FUNCTION upsert_job(job jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
LANGUAGE plpgsql AS $$
DECLARE
  v_job_id bigint;
  v_is_new boolean := false;
BEGIN
  SELECT js.job_id INTO v_job_id
  FROM job_sources js
  WHERE js.source_id = job->>'source'
    AND js.source_job_id = job->>'source_job_id';

  IF v_job_id IS NULL THEN
    INSERT INTO jobs (dedupe_key, company, title, location, remote_model, employment_type,
                      salary_min, salary_max, salary_currency, salary_period,
                      url, description, tags, scope_keywords, posted_at, first_source_id)
    VALUES (job->>'dedupe_key',
            job->>'company',
            job->>'title',
            job->>'location',
            COALESCE(job->>'remote_model', 'unknown'),
            COALESCE(job->>'employment_type', 'unknown'),
            (job->>'salary_min')::integer,
            (job->>'salary_max')::integer,
            job->>'salary_currency',
            job->>'salary_period',
            job->>'url',
            COALESCE(job->>'description', ''),
            jsonb_text_array(job->'tags'),
            jsonb_text_array(job->'scope_keywords'),
            (job->>'posted_at')::timestamptz,
            job->>'source')
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id INTO v_job_id;

    IF v_job_id IS NOT NULL THEN
      v_is_new := true;
    ELSE
      SELECT j.id INTO v_job_id FROM jobs j WHERE j.dedupe_key = job->>'dedupe_key';
    END IF;
  END IF;

  IF NOT v_is_new THEN
    UPDATE jobs j SET last_seen_at = now(), gone_at = NULL WHERE j.id = v_job_id;
  END IF;

  INSERT INTO job_sources (job_id, source_id, source_job_id, url, posted_at, expires_at, initial_load)
  VALUES (v_job_id, job->>'source', job->>'source_job_id', job->>'url', (job->>'posted_at')::timestamptz,
          (job->>'expires_at')::timestamptz, COALESCE((job->>'initial_load')::boolean, false))
  ON CONFLICT (source_id, source_job_id) DO UPDATE
    SET last_seen_at = now(),
        gone_at = NULL,
        tracking_ended_at = NULL,
        url = EXCLUDED.url,
        posted_at = COALESCE(job_sources.posted_at, EXCLUDED.posted_at),
        expires_at = EXCLUDED.expires_at,
        missing_count = 0;

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;

DROP INDEX api_costs_job_id_idx;
ALTER TABLE api_costs DROP COLUMN job_id;
DELETE FROM api_costs WHERE purpose <> 'discovery';
ALTER TABLE api_costs DROP CONSTRAINT api_costs_purpose_check;
ALTER TABLE api_costs ADD CONSTRAINT api_costs_purpose_check CHECK (purpose IN ('discovery'));
DELETE FROM sources s WHERE s.id = 'lookup' AND NOT EXISTS (SELECT 1 FROM job_sources js WHERE js.source_id = s.id);
