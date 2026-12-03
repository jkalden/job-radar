-- migrate:up

-- Himalayas (https://himalayas.app/api), searched with our keywords only,
-- never downloaded as a whole feed. Its terms ask to remove jobs once they
-- expire, so its postings serve the morning digest and are deleted after
-- expiry; they stay out of the market statistics, which would otherwise
-- lose them again week by week.
ALTER TABLE sources
  ADD COLUMN in_market_stats boolean NOT NULL DEFAULT true,
  ADD COLUMN remove_expired boolean NOT NULL DEFAULT false;

INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats, remove_expired)
VALUES ('himalayas', 'Himalayas', 'api', 'none', 'https://himalayas.app', false, true)
ON CONFLICT (id) DO NOTHING;

-- The source's own expiry date (Himalayas: "the latest the job stays listed").
ALTER TABLE job_sources ADD COLUMN expires_at timestamptz;

CREATE OR REPLACE FUNCTION upsert_job(job jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
    LANGUAGE plpgsql
    AS $$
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

  INSERT INTO job_sources (job_id, source_id, source_job_id, url, posted_at, expires_at)
  VALUES (v_job_id, job->>'source', job->>'source_job_id', job->>'url', (job->>'posted_at')::timestamptz,
          (job->>'expires_at')::timestamptz)
  ON CONFLICT (source_id, source_job_id) DO UPDATE
    SET last_seen_at = now(),
        gone_at = NULL,
        tracking_ended_at = NULL,
        url = EXCLUDED.url,
        posted_at = COALESCE(job_sources.posted_at, EXCLUDED.posted_at),
        expires_at = EXCLUDED.expires_at;

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;

CREATE OR REPLACE VIEW market_postings AS
SELECT js.source_id,
       s.name AS source_name,
       js.job_id,
       date_trunc('week', COALESCE(js.posted_at, js.first_seen_at) AT TIME ZONE tz.value)::date AS week_start,
       j.remote_model
FROM job_sources js
JOIN jobs j ON j.id = js.job_id
JOIN sources s ON s.id = js.source_id
CROSS JOIN (SELECT value FROM app_settings WHERE key = 'timezone') tz
WHERE s.in_market_stats;

-- Deletes postings of sources that require it once they expired (without an
-- expiry date: 60 days after the source's date), and the job itself when no
-- other source lists it. Evaluations and search data go with it (cascade).
CREATE FUNCTION remove_expired_postings() RETURNS TABLE (postings_removed integer, jobs_removed integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_job_ids bigint[];
  v_jobs integer;
BEGIN
  WITH removed AS (
    DELETE FROM job_sources js
    USING sources s
    WHERE s.id = js.source_id
      AND s.remove_expired
      AND COALESCE(js.expires_at, COALESCE(js.posted_at, js.first_seen_at) + interval '60 days') < now()
    RETURNING js.job_id
  )
  SELECT array_agg(job_id) INTO v_job_ids FROM removed;

  DELETE FROM jobs j
  WHERE j.id = ANY (COALESCE(v_job_ids, '{}'))
    AND NOT EXISTS (SELECT 1 FROM job_sources o WHERE o.job_id = j.id);
  GET DIAGNOSTICS v_jobs = ROW_COUNT;

  RETURN QUERY SELECT COALESCE(cardinality(v_job_ids), 0), v_jobs;
END
$$;

-- migrate:down

DROP FUNCTION remove_expired_postings();
CREATE OR REPLACE VIEW market_postings AS
SELECT js.source_id,
       s.name AS source_name,
       js.job_id,
       date_trunc('week', COALESCE(js.posted_at, js.first_seen_at) AT TIME ZONE tz.value)::date AS week_start,
       j.remote_model
FROM job_sources js
JOIN jobs j ON j.id = js.job_id
JOIN sources s ON s.id = js.source_id
CROSS JOIN (SELECT value FROM app_settings WHERE key = 'timezone') tz;
CREATE OR REPLACE FUNCTION upsert_job(job jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
    LANGUAGE plpgsql
    AS $$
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

  INSERT INTO job_sources (job_id, source_id, source_job_id, url, posted_at)
  VALUES (v_job_id, job->>'source', job->>'source_job_id', job->>'url', (job->>'posted_at')::timestamptz)
  ON CONFLICT (source_id, source_job_id) DO UPDATE
    SET last_seen_at = now(),
        gone_at = NULL,
        tracking_ended_at = NULL,
        url = EXCLUDED.url,
        posted_at = COALESCE(job_sources.posted_at, EXCLUDED.posted_at);

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;
DELETE FROM jobs WHERE first_source_id = 'himalayas';
DELETE FROM job_sources WHERE source_id = 'himalayas';
DELETE FROM runs WHERE source_id = 'himalayas';
DELETE FROM sources WHERE id = 'himalayas';
ALTER TABLE job_sources DROP COLUMN expires_at;
ALTER TABLE sources DROP COLUMN remove_expired, DROP COLUMN in_market_stats;
