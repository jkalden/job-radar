-- migrate:up

-- Where postings come from.
CREATE TABLE sources (
  id           text PRIMARY KEY,
  name         text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('api', 'mail')),
  -- How we learn that a posting is gone:
  --   missing_from_list  the API returns all open postings; absent means gone
  --   status_endpoint    the API can be asked about a single posting
  --   none               no signal (alert mails): lifetime stays unknown
  gone_signal  text NOT NULL CHECK (gone_signal IN ('missing_from_list', 'status_endpoint', 'none')),
  homepage_url text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

INSERT INTO sources (id, name, kind, gone_signal, homepage_url)
VALUES ('arbeitnow', 'Arbeitnow', 'api', 'missing_from_list', 'https://www.arbeitnow.com');

-- One row per workflow run and source. Later stages use it to catch up on
-- missed days and to count "N days without being seen" in successful runs only.
CREATE TABLE runs (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id      text NOT NULL REFERENCES sources (id),
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  status         text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'success', 'failed')),
  items_fetched  integer,
  items_in_scope integer,
  jobs_new       integer,
  error          text,
  CHECK ((status = 'running') = (finished_at IS NULL))
);

CREATE INDEX runs_source_started_idx ON runs (source_id, started_at DESC);

-- One row per real posting, no matter how many sources show it.
CREATE TABLE jobs (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dedupe_key      text NOT NULL UNIQUE,
  company         text,
  title           text NOT NULL,
  location        text,
  remote_model    text NOT NULL DEFAULT 'unknown'
                  CHECK (remote_model IN ('remote', 'hybrid', 'onsite', 'unknown')),
  employment_type text NOT NULL DEFAULT 'unknown'
                  CHECK (employment_type IN ('permanent', 'fixed_term', 'freelance', 'internship',
                                             'working_student', 'other', 'unknown')),
  salary_min      integer,
  salary_max      integer,
  salary_currency text,
  salary_period   text CHECK (salary_period IN ('year', 'month', 'hour')),
  url             text NOT NULL,
  description     text NOT NULL DEFAULT '',
  tags            text[] NOT NULL DEFAULT '{}',
  scope_keywords  text[] NOT NULL DEFAULT '{}',
  posted_at       timestamptz,
  first_source_id text NOT NULL REFERENCES sources (id),
  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  gone_at         timestamptz,
  CHECK (last_seen_at >= first_seen_at)
);

CREATE INDEX jobs_first_seen_idx ON jobs (first_seen_at);

-- Every appearance of a posting in a source.
CREATE TABLE job_sources (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id        bigint NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  source_id     text NOT NULL REFERENCES sources (id),
  source_job_id text NOT NULL,
  url           text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  gone_at       timestamptz,
  UNIQUE (source_id, source_job_id),
  CHECK (last_seen_at >= first_seen_at)
);

CREATE INDEX job_sources_job_idx ON job_sources (job_id);

-- JSON array of strings -> text[]. Anything that is not an array gives '{}'.
CREATE FUNCTION jsonb_text_array(value jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN jsonb_typeof(value) = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(value))
    ELSE '{}'::text[]
  END
$$;

-- Stores one unified job (the JSON a Code node emits) and says whether it is new.
-- Safe to call any number of times with the same job: it never creates a
-- second row, it only moves last_seen_at forward.
--
-- A posting is recognized in this order:
--   1. same source and same id in that source (survives a changed title)
--   2. same dedupe_key (same posting seen in another source or under a new id)
--   3. otherwise it is new
CREATE FUNCTION upsert_job(job jsonb) RETURNS TABLE (job_id bigint, is_new boolean)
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

  INSERT INTO job_sources (job_id, source_id, source_job_id, url)
  VALUES (v_job_id, job->>'source', job->>'source_job_id', job->>'url')
  ON CONFLICT (source_id, source_job_id) DO UPDATE
    SET last_seen_at = now(), gone_at = NULL, url = EXCLUDED.url;

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;

-- migrate:down

DROP FUNCTION upsert_job(jsonb);
DROP FUNCTION jsonb_text_array(jsonb);
DROP TABLE job_sources;
DROP TABLE jobs;
DROP TABLE runs;
DROP TABLE sources;
