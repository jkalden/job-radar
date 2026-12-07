-- migrate:up

-- Company watchlist: employers whose own public job feed the radar reads
-- (Personio first). Seeded from the employers of earlier relevant finds,
-- grown from new finds. One row per company; a company without a usable feed
-- keeps status 'no_feed' so it is not probed again and again.
CREATE TABLE companies (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text NOT NULL,
  name_key        text NOT NULL UNIQUE,            -- normalizeCompany(name)
  ats             text CHECK (ats IN ('personio')),
  ats_slug        text,
  feed_url        text,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'no_feed')),
  origin          text NOT NULL CHECK (origin IN ('seed', 'found')),
  added_at        timestamptz NOT NULL DEFAULT now(),
  probed_at       timestamptz,
  first_fetch_at  timestamptz,                     -- first complete fetch: its jobs are the "Erstbestand"
  last_success_at timestamptz,
  last_attempt_at timestamptz,
  last_error      text,
  UNIQUE (ats, ats_slug),
  CHECK ((status = 'active') = (feed_url IS NOT NULL))
);

INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats)
VALUES ('personio', 'Personio (Firmenfeeds)', 'api', 'missing_from_list', 'https://www.personio.de', false)
ON CONFLICT (id) DO NOTHING;

-- missing_count: complete, successful fetches of the posting's company feed in
-- a row that did not list it; gone_at is set at 2. A failed fetch counts nothing.
-- initial_load: came with the first fetch of a company (shown once as "Erstbestand").
ALTER TABLE job_sources
  ADD COLUMN missing_count integer NOT NULL DEFAULT 0,
  ADD COLUMN initial_load boolean NOT NULL DEFAULT false;

-- The same posting found again under a slightly different title or on another
-- portal shares this key (src/lib/posting-key.js): company plus title without
-- gender markers, work-mode and place words; rank words such as "Senior" stay.
-- A key that was reported once is never reported again.
ALTER TABLE jobs ADD COLUMN posting_key text;
CREATE INDEX jobs_posting_key_idx ON jobs (posting_key);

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

-- After a complete, successful fetch of one company feed: postings of that
-- company that the feed no longer lists count one more miss; at two misses in
-- a row they are marked gone. $1: company slug, $2: ids the feed listed.
CREATE FUNCTION record_feed_listing(p_slug text, p_ids text[]) RETURNS TABLE (missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_missed integer;
  v_gone integer;
BEGIN
  UPDATE job_sources js
  SET missing_count = js.missing_count + 1,
      gone_at = CASE WHEN js.missing_count + 1 >= 2 THEN COALESCE(js.gone_at, now()) ELSE js.gone_at END
  WHERE js.source_id = 'personio'
    AND js.source_job_id LIKE p_slug || ':%'
    AND js.gone_at IS NULL
    AND NOT (split_part(js.source_job_id, ':', 2) = ANY (p_ids));
  GET DIAGNOSTICS v_missed = ROW_COUNT;

  UPDATE jobs j SET gone_at = now()
  WHERE j.gone_at IS NULL
    AND EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.source_id = 'personio' AND js.source_job_id LIKE p_slug || ':%')
    AND NOT EXISTS (SELECT 1 FROM job_sources o WHERE o.job_id = j.id AND o.gone_at IS NULL);
  GET DIAGNOSTICS v_gone = ROW_COUNT;

  RETURN QUERY SELECT v_missed, v_gone;
END
$$;

-- Saves the outcome of one Personio run. $1: [{ company_id, slug, ok, error, ids: [...] }]
-- Only complete, successful fetches count misses.
CREATE FUNCTION save_feed_results(p_results jsonb) RETURNS TABLE (slug text, ok boolean, missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  r record;
  l record;
BEGIN
  FOR r IN SELECT * FROM jsonb_to_recordset(p_results) AS x (company_id bigint, slug text, ok boolean, error text, ids jsonb) LOOP
    UPDATE companies c
    SET last_attempt_at = now(),
        last_success_at = CASE WHEN r.ok THEN now() ELSE c.last_success_at END,
        first_fetch_at = CASE WHEN r.ok THEN COALESCE(c.first_fetch_at, now()) ELSE c.first_fetch_at END,
        last_error = CASE WHEN r.ok THEN NULL ELSE left(r.error, 500) END
    WHERE c.id = r.company_id;
    IF r.ok THEN
      SELECT * INTO l FROM record_feed_listing(r.slug, ARRAY(SELECT jsonb_array_elements_text(r.ids)));
      RETURN QUERY SELECT r.slug, true, l.missed, l.gone;
    ELSE
      RETURN QUERY SELECT r.slug, false, 0, 0;
    END IF;
  END LOOP;
END
$$;

-- migrate:down

DROP FUNCTION save_feed_results(jsonb);

DROP FUNCTION record_feed_listing(text, text[]);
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
DROP INDEX jobs_posting_key_idx;
ALTER TABLE jobs DROP COLUMN posting_key;
ALTER TABLE job_sources DROP COLUMN initial_load, DROP COLUMN missing_count;
DELETE FROM jobs WHERE first_source_id = 'personio';
DELETE FROM job_sources WHERE source_id = 'personio';
DELETE FROM runs WHERE source_id = 'personio';
DELETE FROM sources WHERE id = 'personio';
DROP TABLE companies;
