\restrict dbmate

-- Dumped from database version 17.12 (Debian 17.12-1.pgdg13+1)
-- Dumped by pg_dump version 18.7

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: vector; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;


--
-- Name: EXTENSION vector; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION vector IS 'vector data type and ivfflat and hnsw access methods';


--
-- Name: claim_drafts(integer, integer, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_drafts(p_min_fit integer, p_per_day integer, p_budget_usd numeric) RETURNS SETOF bigint
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_used integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('claim_drafts'));
  IF (SELECT usd FROM model_spend_this_month) >= p_budget_usd THEN RETURN; END IF;

  -- A draft that can still be tried again has not used its place of the day.
  SELECT count(*) INTO v_used
  FROM application_drafts d, app_settings tz
  WHERE tz.key = 'timezone'
    AND (d.claimed_at AT TIME ZONE tz.value)::date = (now() AT TIME ZONE tz.value)::date
    AND NOT (d.attempts < 3 AND (d.status = 'failed' OR (d.status = 'writing' AND d.claimed_at < now() - interval '1 hour')));

  RETURN QUERY
  WITH wanted AS (
    SELECT DISTINCT ON (j.posting_key) j.posting_key, j.id, e.scored_at
    FROM jobs j
    JOIN evaluations e ON e.job_id = j.id
    LEFT JOIN application_drafts d ON d.posting_key = j.posting_key
    WHERE j.posting_key IS NOT NULL
      AND e.outcome = 'model_scored' AND e.result = 'treffer' AND e.fit >= p_min_fit
      AND cardinality(e.exclusions) = 0
      AND e.scored_at > now() - interval '48 hours'
      AND length(btrim(j.description)) >= 300
      AND j.gone_at IS NULL AND e.closed_at IS NULL
      AND (e.application_deadline IS NULL OR e.application_deadline >= (now() AT TIME ZONE 'Europe/Berlin')::date)
      -- Status and suspicion count for the posting, whichever variant has them.
      AND NOT EXISTS (SELECT 1 FROM jobs v LEFT JOIN evaluations ve ON ve.job_id = v.id
                      WHERE v.posting_key = j.posting_key
                        AND (v.application_status IS NOT NULL OR ve.injection_suspected))
      AND (d.posting_key IS NULL
           OR (d.attempts < 3 AND (d.status = 'failed' OR (d.status = 'writing' AND d.claimed_at < now() - interval '1 hour'))))
    ORDER BY j.posting_key, e.fit DESC, j.id
  )
  INSERT INTO application_drafts AS d (posting_key, job_id)
  SELECT w.posting_key, w.id FROM wanted w
  ORDER BY w.scored_at DESC, w.id
  LIMIT greatest(p_per_day - v_used, 0)
  ON CONFLICT (posting_key) DO UPDATE
    SET status = 'writing', attempts = d.attempts + 1, claimed_at = now(), job_id = EXCLUDED.job_id
  RETURNING d.job_id;
END
$$;


--
-- Name: first_signal(text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.first_signal(p_posting_key text, p_as_of timestamp with time zone DEFAULT now()) RETURNS TABLE(signal_at timestamp with time zone, basis text)
    LANGUAGE sql STABLE
    AS $$
  SELECT seen.at, seen.basis
  FROM jobs v
  JOIN job_sources js ON js.job_id = v.id
  JOIN sources s ON s.id = js.source_id
  CROSS JOIN LATERAL (SELECT js.published_on::timestamp AT TIME ZONE
                             (SELECT tz.value FROM app_settings tz WHERE tz.key = 'timezone') AS at) day
  CROSS JOIN LATERAL (SELECT CASE WHEN s.kind = 'mail' THEN COALESCE(js.posted_at, js.first_seen_at)
                                  WHEN day.at < js.first_seen_at THEN day.at
                                  ELSE js.first_seen_at END AS at,
                             CASE WHEN s.kind = 'mail' THEN 'mail'
                                  WHEN day.at < js.first_seen_at THEN 'agent_day'
                                  WHEN s.id = 'agent' THEN 'agent'
                                  ELSE 'feed' END AS basis) seen
  WHERE v.posting_key = p_posting_key
    AND v.first_seen_at > p_as_of - interval '14 days'
    AND js.first_seen_at <= p_as_of
  ORDER BY seen.at, seen.basis
  LIMIT 1
$$;


--
-- Name: import_agent_posting(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.import_agent_posting(r jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_job_id bigint := (r->>'job_id')::bigint;
  v_is_new boolean := false;
BEGIN
  IF r ? 'posting' THEN
    SELECT s.job_id, s.is_new INTO v_job_id, v_is_new FROM store_posting(r->'posting') AS s;
    -- 04 Process New Jobs would set the key later; the rating below needs it now.
    UPDATE jobs j SET posting_key = r->>'posting_key' WHERE j.id = v_job_id AND j.posting_key IS NULL;
    IF r ? 'page' THEN
      INSERT INTO api_costs (purpose, problems, found, job_id)
      VALUES ('agent_page', jsonb_text_array(r->'page'->'problems'), (r->'page'->>'found')::integer, v_job_id);
      -- The employer's own page says the posting is closed: kept, never scored or reported.
      IF v_is_new AND (r->'page'->>'closed')::boolean THEN
        UPDATE jobs j SET gone_at = now() WHERE j.id = v_job_id;
      END IF;
    END IF;
  END IF;

  -- The earliest day any list gave; also for postings an earlier list without the column stored.
  IF r->>'published_on' IS NOT NULL THEN
    UPDATE job_sources js SET published_on = LEAST(js.published_on, (r->>'published_on')::date)
    WHERE js.job_id = v_job_id AND js.source_id = 'agent' AND js.source_job_id = r->>'source_job_id';
  END IF;

  -- The rating belongs to the posting, so to every stored variant of it.
  IF r->>'agent_fit' IS NOT NULL THEN
    UPDATE jobs j SET agent_fit = (r->>'agent_fit')::numeric
    WHERE j.id = v_job_id
       OR j.posting_key = (SELECT own.posting_key FROM jobs own WHERE own.id = v_job_id);
  END IF;

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;


--
-- Name: jsonb_text_array(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.jsonb_text_array(value jsonb) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT CASE
    WHEN jsonb_typeof(value) = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(value))
    ELSE '{}'::text[]
  END
$$;


--
-- Name: posting_speed(date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.posting_speed(p_week_start date) RETURNS TABLE(signal_basis text, report_kind text, hours_to_report numeric, hours_to_apply numeric, reported_in_week boolean, applied_in_week boolean)
    LANGUAGE sql STABLE
    AS $$
  WITH bounds AS (
    SELECT p_week_start::timestamp AT TIME ZONE tz.value AS since,
           (p_week_start + 7)::timestamp AT TIME ZONE tz.value AS until
    FROM app_settings tz WHERE tz.key = 'timezone'
  ), reported AS (
    SELECT DISTINCT ON (j.posting_key) j.posting_key, n.sent_at, n.kind
    FROM notification_jobs nj
    JOIN notifications n ON n.id = nj.notification_id
    JOIN jobs j ON j.id = nj.job_id
    WHERE j.posting_key IS NOT NULL
    ORDER BY j.posting_key, n.sent_at, n.id
  ), applied AS (
    SELECT posting_key, min(applied_at) AS applied_at
    FROM jobs
    WHERE applied_at IS NOT NULL AND posting_key IS NOT NULL
    GROUP BY posting_key
  ), postings AS (
    SELECT COALESCE(r.posting_key, a.posting_key) AS posting_key, r.sent_at AS reported_at, r.kind, a.applied_at,
           r.sent_at >= b.since AND r.sent_at < b.until AS reported_in_week,
           a.applied_at >= b.since AND a.applied_at < b.until AS applied_in_week
    FROM reported r FULL JOIN applied a ON a.posting_key = r.posting_key
    CROSS JOIN bounds b
  )
  SELECT f.basis, p.kind,
         round(extract(epoch FROM p.reported_at - f.signal_at) / 3600, 1),
         round(extract(epoch FROM p.applied_at - f.signal_at) / 3600, 1),
         COALESCE(p.reported_in_week, false), COALESCE(p.applied_in_week, false)
  FROM postings p
  LEFT JOIN LATERAL first_signal(p.posting_key, COALESCE(p.reported_at, p.applied_at)) f ON true
  WHERE p.reported_in_week OR p.applied_in_week
$$;


--
-- Name: record_feed_listing(text, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_feed_listing(p_prefix text, p_ids text[]) RETURNS TABLE(missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_missed integer;
  v_gone integer;
BEGIN
  UPDATE job_sources js
  SET missing_count = 0, last_seen_at = now()
  WHERE js.source_id = 'watchlist' AND js.source_job_id = ANY (p_ids) AND js.gone_at IS NULL;

  -- upsert_job resets only missing_count, so a count of 0 starts a new missing_since.
  UPDATE job_sources js
  SET missing_count = js.missing_count + 1,
      missing_since = CASE WHEN js.missing_count = 0 THEN now() ELSE js.missing_since END,
      gone_at = CASE WHEN js.missing_count >= 1 AND js.missing_since <= now() - interval '23 hours' THEN now() END
  WHERE js.source_id = 'watchlist'
    AND starts_with(js.source_job_id, p_prefix)
    AND js.gone_at IS NULL
    AND NOT (js.source_job_id = ANY (p_ids));
  GET DIAGNOSTICS v_missed = ROW_COUNT;

  UPDATE jobs j SET gone_at = now()
  WHERE j.gone_at IS NULL
    AND EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.source_id = 'watchlist' AND starts_with(js.source_job_id, p_prefix))
    AND NOT EXISTS (SELECT 1 FROM job_sources o WHERE o.job_id = j.id AND o.gone_at IS NULL);
  GET DIAGNOSTICS v_gone = ROW_COUNT;

  RETURN QUERY SELECT v_missed, v_gone;
END
$$;


--
-- Name: record_scoring(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_scoring(payload jsonb) RETURNS TABLE(job_id bigint, decision text, final_saved boolean)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_job_id bigint := (payload->>'job_id')::bigint;
  v_attempt jsonb := payload->'attempt';
  v_final jsonb := payload->'final';
  v_eval jsonb := payload->'final'->'evaluation';
  v_saved boolean := false;
BEGIN
  INSERT INTO evaluation_attempts (job_id, step, model, status, stop_reason, problems,
                                   input_tokens, output_tokens, cost_usd, evaluation, raw_text)
  VALUES (v_job_id,
          v_attempt->>'step',
          v_attempt->>'model',
          v_attempt->>'status',
          v_attempt->>'stop_reason',
          jsonb_text_array(v_attempt->'problems'),
          (v_attempt->>'input_tokens')::integer,
          (v_attempt->>'output_tokens')::integer,
          (v_attempt->>'cost_usd')::numeric,
          NULLIF(v_attempt->'evaluation', 'null'::jsonb),
          v_attempt->>'raw_text');

  IF jsonb_typeof(v_final) = 'object' THEN
    UPDATE evaluations ev
    SET outcome                 = v_final->>'outcome',
        decided_by_model        = v_final->>'model',
        fit                     = COALESCE((v_final->>'fit')::smallint, (v_eval->>'fit')::smallint),
        remote_share            = v_eval->>'remote_share',
        work_focus              = v_eval->>'work_focus',
        salary_at_least_50k_eur = v_eval->>'salary_at_least_50k_eur',
        key_requirements        = jsonb_text_array(v_eval->'key_requirements'),
        skill_tags              = jsonb_text_array(v_eval->'skill_tags'),
        reason                  = v_eval->>'reason',
        confidence              = v_eval->>'confidence',
        injection_suspected     = (v_eval->>'injection_suspected')::boolean,
        doubts                  = jsonb_text_array(v_final->'doubts'),
        remote_evidence         = v_eval->>'remote_evidence',
        client_contact          = v_eval->>'client_contact',
        training_share          = v_eval->>'training_share',
        years_experience        = v_eval->>'years_experience',
        salary_max_eur_per_year = COALESCE((v_final->>'salary_max_eur_per_year')::integer, (v_eval->>'salary_max_eur_per_year')::integer),
        schedule                = v_eval->>'schedule',
        contract                = v_eval->>'contract',
        open_points             = jsonb_text_array(v_eval->'open_points'),
        exclusions              = jsonb_text_array(v_final->'exclusions'),
        result                  = v_final->>'result',
        review_points           = jsonb_text_array(v_final->'review_points'),
        notes                   = jsonb_text_array(v_final->'notes'),
        office_duty             = v_eval->>'office_duty',
        residence               = v_eval->>'residence',
        start_kind              = v_eval->>'start',
        start_month             = NULLIF(v_eval->>'start_month', ''),
        proof                   = NULLIF(v_eval->>'proof', ''),
        gap                     = NULLIF(v_eval->>'gap', ''),
        application_deadline    = NULLIF(v_final->>'application_deadline', '')::date,
        cost_usd                = (SELECT COALESCE(sum(ea.cost_usd), 0)
                                   FROM evaluation_attempts ea WHERE ea.job_id = v_job_id),
        scored_at               = now()
    WHERE ev.job_id = v_job_id AND ev.outcome = 'rules_passed';
    v_saved := FOUND;
  END IF;

  RETURN QUERY SELECT v_job_id, payload->>'decision', v_saved;
END
$$;


--
-- Name: remove_expired_postings(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_expired_postings() RETURNS TABLE(postings_removed integer, jobs_removed integer)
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


--
-- Name: save_feed_results(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_feed_results(p_results jsonb) RETURNS TABLE(prefix text, ok boolean, missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  r record;
  l record;
BEGIN
  FOR r IN SELECT * FROM jsonb_to_recordset(p_results) AS x (company_id bigint, prefix text, ok boolean, error text, ids jsonb) LOOP
    UPDATE companies c
    SET last_attempt_at = now(),
        last_success_at = CASE WHEN r.ok THEN now() ELSE c.last_success_at END,
        first_fetch_at = CASE WHEN r.ok THEN COALESCE(c.first_fetch_at, now()) ELSE c.first_fetch_at END,
        last_error = CASE WHEN r.ok THEN NULL ELSE left(r.error, 500) END
    WHERE c.id = r.company_id;
    IF r.ok THEN
      SELECT * INTO l FROM record_feed_listing(r.prefix, ARRAY(SELECT jsonb_array_elements_text(r.ids)));
      RETURN QUERY SELECT r.prefix, true, l.missed, l.gone;
    ELSE
      RETURN QUERY SELECT r.prefix, false, 0, 0;
    END IF;
  END LOOP;
END
$$;


--
-- Name: store_posting(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.store_posting(p jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: upsert_job(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.upsert_job(job jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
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


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: api_costs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.api_costs (
    id bigint NOT NULL,
    purpose text NOT NULL,
    model text,
    searches integer DEFAULT 0 NOT NULL,
    cost_usd numeric(12,8) DEFAULT 0 NOT NULL,
    problems text[] DEFAULT '{}'::text[] NOT NULL,
    found integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    job_id bigint,
    CONSTRAINT api_costs_purpose_check CHECK ((purpose = ANY (ARRAY['discovery'::text, 'posting_lookup'::text, 'agent_page'::text, 'application_draft'::text])))
);


--
-- Name: api_costs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.api_costs ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.api_costs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: app_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_settings (
    key text NOT NULL,
    value text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: application_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.application_drafts (
    posting_key text NOT NULL,
    job_id bigint NOT NULL,
    status text DEFAULT 'writing'::text NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    draft jsonb,
    CONSTRAINT application_drafts_check CHECK (((status = 'ready'::text) = (draft IS NOT NULL))),
    CONSTRAINT application_drafts_status_check CHECK ((status = ANY (ARRAY['writing'::text, 'ready'::text, 'failed'::text, 'declined'::text])))
);


--
-- Name: companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.companies (
    id bigint NOT NULL,
    name text NOT NULL,
    name_key text NOT NULL,
    ats text,
    ats_slug text,
    feed_url text,
    status text DEFAULT 'pending'::text NOT NULL,
    origin text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    probed_at timestamp with time zone,
    first_fetch_at timestamp with time zone,
    last_success_at timestamp with time zone,
    last_attempt_at timestamp with time zone,
    last_error text,
    searched_at timestamp with time zone,
    CONSTRAINT companies_ats_check CHECK ((ats = ANY (ARRAY['personio'::text, 'greenhouse'::text, 'ashby'::text, 'recruitee'::text, 'softgarden'::text, 'teamtailor'::text, 'dvinci'::text, 'workable'::text, 'lever'::text, 'careers'::text]))),
    CONSTRAINT companies_check CHECK (((status = 'active'::text) = (feed_url IS NOT NULL))),
    CONSTRAINT companies_origin_check CHECK ((origin = ANY (ARRAY['seed'::text, 'found'::text, 'agent'::text]))),
    CONSTRAINT companies_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'no_feed'::text])))
);


--
-- Name: companies_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.companies ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.companies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: evaluation_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.evaluation_attempts (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    step text NOT NULL,
    model text,
    status text NOT NULL,
    stop_reason text,
    problems text[] DEFAULT '{}'::text[] NOT NULL,
    input_tokens integer,
    output_tokens integer,
    cost_usd numeric(12,8),
    evaluation jsonb,
    raw_text text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT evaluation_attempts_status_check CHECK ((status = ANY (ARRAY['ok'::text, 'invalid'::text, 'refused'::text, 'truncated'::text, 'api_error'::text]))),
    CONSTRAINT evaluation_attempts_step_check CHECK ((step = ANY (ARRAY['haiku'::text, 'sonnet'::text])))
);


--
-- Name: evaluation_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.evaluation_attempts ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.evaluation_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: evaluations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.evaluations (
    job_id bigint NOT NULL,
    outcome text NOT NULL,
    rule_reasons jsonb DEFAULT '[]'::jsonb NOT NULL,
    evaluated_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_model text,
    fit smallint,
    remote_share text,
    work_focus text,
    salary_at_least_50k_eur text,
    key_requirements text[] DEFAULT '{}'::text[] NOT NULL,
    skill_tags text[] DEFAULT '{}'::text[] NOT NULL,
    reason text,
    confidence text,
    injection_suspected boolean,
    doubts text[] DEFAULT '{}'::text[] NOT NULL,
    cost_usd numeric(12,8) DEFAULT 0 NOT NULL,
    scored_at timestamp with time zone,
    remote_evidence text,
    client_contact text,
    training_share text,
    years_experience text,
    salary_max_eur_per_year integer,
    schedule text,
    contract text,
    open_points text[] DEFAULT '{}'::text[] NOT NULL,
    exclusions text[] DEFAULT '{}'::text[] NOT NULL,
    result text,
    review_points text[] DEFAULT '{}'::text[] NOT NULL,
    notes text[] DEFAULT '{}'::text[] NOT NULL,
    office_duty text,
    residence text,
    start_kind text,
    start_month text,
    proof text,
    gap text,
    application_deadline date,
    closed_at timestamp with time zone,
    closed_reason text,
    CONSTRAINT evaluations_fit_check CHECK (((fit >= 1) AND (fit <= 10))),
    CONSTRAINT evaluations_outcome_check CHECK ((outcome = ANY (ARRAY['rules_rejected'::text, 'rules_passed'::text, 'model_scored'::text, 'unclear'::text]))),
    CONSTRAINT evaluations_result_check CHECK ((result = ANY (ARRAY['treffer'::text, 'prueffall'::text, 'ausschluss'::text, 'kein_treffer'::text, 'anzeige_oeffnen'::text])))
);


--
-- Name: job_search; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_search (
    job_id bigint NOT NULL,
    model text NOT NULL,
    match_text text NOT NULL,
    fts_text text NOT NULL,
    fts tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, fts_text)) STORED,
    requirements_found boolean NOT NULL,
    embedding public.vector(384) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: job_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_sources (
    id bigint NOT NULL,
    job_id bigint NOT NULL,
    source_id text NOT NULL,
    source_job_id text NOT NULL,
    url text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    gone_at timestamp with time zone,
    posted_at timestamp with time zone,
    status_checked_at timestamp with time zone,
    tracking_ended_at timestamp with time zone,
    expires_at timestamp with time zone,
    missing_count integer DEFAULT 0 NOT NULL,
    initial_load boolean DEFAULT false NOT NULL,
    missing_since timestamp with time zone,
    published_on date,
    CONSTRAINT job_sources_check CHECK ((last_seen_at >= first_seen_at))
);


--
-- Name: job_sources_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.job_sources ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.job_sources_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.jobs (
    id bigint NOT NULL,
    dedupe_key text NOT NULL,
    company text,
    title text NOT NULL,
    location text,
    remote_model text DEFAULT 'unknown'::text NOT NULL,
    employment_type text DEFAULT 'unknown'::text NOT NULL,
    salary_min integer,
    salary_max integer,
    salary_currency text,
    salary_period text,
    url text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    scope_keywords text[] DEFAULT '{}'::text[] NOT NULL,
    posted_at timestamp with time zone,
    first_source_id text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    gone_at timestamp with time zone,
    skills text[],
    skills_version text,
    posting_key text,
    application_status text,
    application_status_at timestamp with time zone,
    relevance text,
    relevance_at timestamp with time zone,
    relevance_source text,
    agent_fit numeric(3,1),
    applied_at timestamp with time zone,
    CONSTRAINT jobs_agent_fit_check CHECK (((agent_fit >= (0)::numeric) AND (agent_fit <= (10)::numeric))),
    CONSTRAINT jobs_application_status_at_check CHECK (((application_status IS NULL) = (application_status_at IS NULL))),
    CONSTRAINT jobs_application_status_check CHECK ((application_status = ANY (ARRAY['beworben'::text, 'gespraech'::text, 'angebot'::text, 'absage'::text, 'kein_interesse'::text]))),
    CONSTRAINT jobs_applied_at_check CHECK (((applied_at IS NULL) OR (application_status IS NOT NULL))),
    CONSTRAINT jobs_check CHECK ((last_seen_at >= first_seen_at)),
    CONSTRAINT jobs_employment_type_check CHECK ((employment_type = ANY (ARRAY['permanent'::text, 'fixed_term'::text, 'freelance'::text, 'internship'::text, 'working_student'::text, 'other'::text, 'unknown'::text]))),
    CONSTRAINT jobs_relevance_check CHECK ((relevance = ANY (ARRAY['ja'::text, 'nein'::text]))),
    CONSTRAINT jobs_relevance_source_check CHECK ((relevance_source = ANY (ARRAY['agent'::text, 'jens'::text]))),
    CONSTRAINT jobs_relevance_source_check2 CHECK (((relevance IS NULL) = (relevance_source IS NULL))),
    CONSTRAINT jobs_remote_model_check CHECK ((remote_model = ANY (ARRAY['remote'::text, 'hybrid'::text, 'onsite'::text, 'unknown'::text]))),
    CONSTRAINT jobs_salary_period_check CHECK ((salary_period = ANY (ARRAY['year'::text, 'month'::text, 'hour'::text])))
);


--
-- Name: jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.jobs ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: mail_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mail_messages (
    message_id text NOT NULL,
    provider text,
    kind text NOT NULL,
    received_at timestamp with time zone,
    postings integer DEFAULT 0 NOT NULL,
    postings_in_scope integer DEFAULT 0 NOT NULL,
    problems text[] DEFAULT '{}'::text[] NOT NULL,
    run_id bigint,
    processed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mail_messages_kind_check CHECK ((kind = ANY (ARRAY['alert'::text, 'ignored'::text, 'unknown'::text])))
);


--
-- Name: sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sources (
    id text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    gone_signal text NOT NULL,
    homepage_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    in_market_stats boolean DEFAULT true NOT NULL,
    remove_expired boolean DEFAULT false NOT NULL,
    expected boolean DEFAULT false NOT NULL,
    CONSTRAINT sources_gone_signal_check CHECK ((gone_signal = ANY (ARRAY['missing_from_list'::text, 'status_endpoint'::text, 'none'::text]))),
    CONSTRAINT sources_kind_check CHECK ((kind = ANY (ARRAY['api'::text, 'mail'::text])))
);


--
-- Name: market_postings; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.market_postings AS
 SELECT js.source_id,
    s.name AS source_name,
    js.job_id,
    (date_trunc('week'::text, (COALESCE(js.posted_at, js.first_seen_at) AT TIME ZONE tz.value)))::date AS week_start,
    j.remote_model
   FROM (((public.job_sources js
     JOIN public.jobs j ON ((j.id = js.job_id)))
     JOIN public.sources s ON ((s.id = js.source_id)))
     CROSS JOIN ( SELECT app_settings.value
           FROM public.app_settings
          WHERE (app_settings.key = 'timezone'::text)) tz)
  WHERE s.in_market_stats;


--
-- Name: market_jobs; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.market_jobs AS
 SELECT j.id AS job_id,
    p.week_start,
    p.source_count,
    j.remote_model,
    j.skills
   FROM (public.jobs j
     JOIN ( SELECT market_postings.job_id,
            min(market_postings.week_start) AS week_start,
            count(DISTINCT market_postings.source_id) AS source_count
           FROM public.market_postings
          GROUP BY market_postings.job_id) p ON ((p.job_id = j.id)));


--
-- Name: market_lifetimes; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.market_lifetimes AS
 SELECT js.id AS job_source_id,
    js.source_id,
    s.name AS source_name,
    js.job_id,
    (js.gone_at IS NOT NULL) AS closed,
    GREATEST((0)::numeric, (EXTRACT(epoch FROM (js.first_seen_at - t.start_at)) / (86400)::numeric)) AS entry_days,
    GREATEST((0)::numeric, (EXTRACT(epoch FROM (t.end_at - t.start_at)) / (86400)::numeric)) AS end_days
   FROM ((public.job_sources js
     JOIN public.sources s ON ((s.id = js.source_id)))
     CROSS JOIN LATERAL ( SELECT COALESCE(js.posted_at, js.first_seen_at) AS start_at,
                CASE
                    WHEN (js.gone_at IS NOT NULL) THEN js.gone_at
                    WHEN (js.tracking_ended_at IS NOT NULL) THEN js.tracking_ended_at
                    ELSE GREATEST(js.status_checked_at, js.last_seen_at)
                END AS end_at) t)
  WHERE ((s.gone_signal <> 'none'::text) AND s.in_market_stats);


--
-- Name: market_survival; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.market_survival AS
 WITH spans AS (
         SELECT market_lifetimes.source_id,
            market_lifetimes.closed,
            floor(market_lifetimes.entry_days) AS entry_day,
                CASE
                    WHEN market_lifetimes.closed THEN GREATEST((1)::numeric, ceil(market_lifetimes.end_days))
                    ELSE market_lifetimes.end_days
                END AS exit_day
           FROM public.market_lifetimes
        ), events AS (
         SELECT spans.source_id,
            (spans.exit_day)::integer AS day,
            count(*) AS closed
           FROM spans
          WHERE spans.closed
          GROUP BY spans.source_id, spans.exit_day
        ), steps AS (
         SELECT e.source_id,
            e.day,
            e.closed,
            ( SELECT count(*) AS count
                   FROM spans s
                  WHERE ((s.source_id = e.source_id) AND (s.entry_day < (e.day)::numeric) AND (s.exit_day >= (e.day)::numeric))) AS at_risk
           FROM events e
        )
 SELECT source_id,
    day,
    closed,
    at_risk,
        CASE
            WHEN bool_or((closed >= at_risk)) OVER w THEN (0)::double precision
            ELSE exp(sum(
            CASE
                WHEN (closed < at_risk) THEN ln(((1)::double precision - ((closed)::double precision / (at_risk)::double precision)))
                ELSE NULL::double precision
            END) OVER w)
        END AS still_online
   FROM steps
  WINDOW w AS (PARTITION BY source_id ORDER BY day);


--
-- Name: market_lifetime_summary; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.market_lifetime_summary AS
 SELECT source_id,
    source_name,
    count(*) AS tracked,
    count(*) FILTER (WHERE closed) AS closed,
    ( SELECT min(s.day) AS min
           FROM public.market_survival s
          WHERE ((s.source_id = l.source_id) AND (s.still_online <= (0.5)::double precision))) AS median_days,
        CASE
            WHEN bool_or(((end_days >= (14)::numeric) AND (entry_days < (14)::numeric))) THEN COALESCE(( SELECT round((min(s.still_online))::numeric, 3) AS round
               FROM public.market_survival s
              WHERE ((s.source_id = l.source_id) AND (s.day <= 14))), (1)::numeric)
            ELSE NULL::numeric
        END AS online_after_14_days
   FROM public.market_lifetimes l
  GROUP BY source_id, source_name;


--
-- Name: market_weekly; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.market_weekly AS
 SELECT week_start,
    (to_char((week_start)::timestamp with time zone, 'IW'::text))::integer AS iso_week,
    count(*) AS new_jobs,
    count(*) FILTER (WHERE (source_count > 1)) AS in_several_sources,
    round(avg(((remote_model = 'remote'::text))::integer), 3) AS remote_share
   FROM public.market_jobs
  GROUP BY week_start;


--
-- Name: market_weekly_skills; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.market_weekly_skills AS
 SELECT mj.week_start,
    skill.skill,
    count(*) AS jobs,
    round(((count(*))::numeric / (w.new_jobs)::numeric), 3) AS share
   FROM ((public.market_jobs mj
     CROSS JOIN LATERAL unnest(mj.skills) skill(skill))
     JOIN public.market_weekly w ON ((w.week_start = mj.week_start)))
  GROUP BY mj.week_start, skill.skill, w.new_jobs;


--
-- Name: market_weekly_sources; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.market_weekly_sources AS
 SELECT week_start,
    source_id,
    source_name,
    count(*) AS new_postings,
    round(avg(((remote_model = 'remote'::text))::integer), 3) AS remote_share
   FROM public.market_postings
  GROUP BY week_start, source_id, source_name;


--
-- Name: measurement_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.measurement_history (
    measured_on date NOT NULL,
    measurement jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: model_spend_this_month; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.model_spend_this_month AS
 SELECT (COALESCE(( SELECT sum(ea.cost_usd) AS sum
           FROM public.evaluation_attempts ea
          WHERE (date_trunc('month'::text, (ea.created_at AT TIME ZONE tz.value)) = date_trunc('month'::text, (now() AT TIME ZONE tz.value)))), (0)::numeric) + COALESCE(( SELECT sum(ac.cost_usd) AS sum
           FROM public.api_costs ac
          WHERE (date_trunc('month'::text, (ac.created_at AT TIME ZONE tz.value)) = date_trunc('month'::text, (now() AT TIME ZONE tz.value)))), (0)::numeric)) AS usd
   FROM public.app_settings tz
  WHERE (key = 'timezone'::text);


--
-- Name: notification_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_jobs (
    notification_id bigint NOT NULL,
    job_id bigint NOT NULL
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id bigint NOT NULL,
    kind text NOT NULL,
    period_date date NOT NULL,
    job_count integer DEFAULT 0 NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notifications_kind_check CHECK ((kind = ANY (ARRAY['morning_digest'::text, 'weekly_report'::text, 'instant_report'::text])))
);


--
-- Name: notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.notifications ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.runs (
    id bigint NOT NULL,
    source_id text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    status text DEFAULT 'running'::text NOT NULL,
    items_fetched integer,
    items_in_scope integer,
    jobs_new integer,
    error text,
    n8n_execution_id text,
    CONSTRAINT runs_check CHECK (((status = 'running'::text) = (finished_at IS NULL))),
    CONSTRAINT runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'success'::text, 'failed'::text])))
);


--
-- Name: runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.runs ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);


--
-- Name: scope_rejects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scope_rejects (
    source_id text NOT NULL,
    source_job_id text NOT NULL,
    title text NOT NULL,
    company text,
    url text,
    reason text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: search_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.search_profiles (
    id bigint NOT NULL,
    model text NOT NULL,
    profile_hash text NOT NULL,
    query_text text NOT NULL,
    search_terms text[] NOT NULL,
    embedding public.vector(384) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: search_profiles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.search_profiles ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.search_profiles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: api_costs api_costs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_costs
    ADD CONSTRAINT api_costs_pkey PRIMARY KEY (id);


--
-- Name: app_settings app_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_settings
    ADD CONSTRAINT app_settings_pkey PRIMARY KEY (key);


--
-- Name: application_drafts application_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_drafts
    ADD CONSTRAINT application_drafts_pkey PRIMARY KEY (posting_key);


--
-- Name: companies companies_ats_ats_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_ats_ats_slug_key UNIQUE (ats, ats_slug);


--
-- Name: companies companies_name_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_name_key_key UNIQUE (name_key);


--
-- Name: companies companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_pkey PRIMARY KEY (id);


--
-- Name: evaluation_attempts evaluation_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evaluation_attempts
    ADD CONSTRAINT evaluation_attempts_pkey PRIMARY KEY (id);


--
-- Name: evaluations evaluations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evaluations
    ADD CONSTRAINT evaluations_pkey PRIMARY KEY (job_id);


--
-- Name: job_search job_search_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_search
    ADD CONSTRAINT job_search_pkey PRIMARY KEY (job_id);


--
-- Name: job_sources job_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_sources
    ADD CONSTRAINT job_sources_pkey PRIMARY KEY (id);


--
-- Name: job_sources job_sources_source_id_source_job_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_sources
    ADD CONSTRAINT job_sources_source_id_source_job_id_key UNIQUE (source_id, source_job_id);


--
-- Name: jobs jobs_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_dedupe_key_key UNIQUE (dedupe_key);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: mail_messages mail_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mail_messages
    ADD CONSTRAINT mail_messages_pkey PRIMARY KEY (message_id);


--
-- Name: measurement_history measurement_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.measurement_history
    ADD CONSTRAINT measurement_history_pkey PRIMARY KEY (measured_on);


--
-- Name: notification_jobs notification_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_jobs
    ADD CONSTRAINT notification_jobs_pkey PRIMARY KEY (notification_id, job_id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: runs runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: scope_rejects scope_rejects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scope_rejects
    ADD CONSTRAINT scope_rejects_pkey PRIMARY KEY (source_id, source_job_id);


--
-- Name: search_profiles search_profiles_model_profile_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.search_profiles
    ADD CONSTRAINT search_profiles_model_profile_hash_key UNIQUE (model, profile_hash);


--
-- Name: search_profiles search_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.search_profiles
    ADD CONSTRAINT search_profiles_pkey PRIMARY KEY (id);


--
-- Name: sources sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sources
    ADD CONSTRAINT sources_pkey PRIMARY KEY (id);


--
-- Name: api_costs_job_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX api_costs_job_id_idx ON public.api_costs USING btree (job_id) WHERE (job_id IS NOT NULL);


--
-- Name: evaluation_attempts_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX evaluation_attempts_created_idx ON public.evaluation_attempts USING btree (created_at);


--
-- Name: evaluation_attempts_job_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX evaluation_attempts_job_idx ON public.evaluation_attempts USING btree (job_id);


--
-- Name: job_search_fts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_search_fts_idx ON public.job_search USING gin (fts);


--
-- Name: job_sources_job_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_sources_job_idx ON public.job_sources USING btree (job_id);


--
-- Name: jobs_first_seen_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_first_seen_idx ON public.jobs USING btree (first_seen_at);


--
-- Name: jobs_posting_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_posting_key_idx ON public.jobs USING btree (posting_key);


--
-- Name: notification_jobs_job_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_jobs_job_idx ON public.notification_jobs USING btree (job_id);


--
-- Name: notifications_once_per_period_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX notifications_once_per_period_idx ON public.notifications USING btree (kind, period_date) WHERE (kind <> 'instant_report'::text);


--
-- Name: runs_execution_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX runs_execution_idx ON public.runs USING btree (n8n_execution_id) WHERE (status = 'running'::text);


--
-- Name: runs_source_started_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX runs_source_started_idx ON public.runs USING btree (source_id, started_at DESC);


--
-- Name: scope_rejects_first_seen_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scope_rejects_first_seen_idx ON public.scope_rejects USING btree (first_seen_at);


--
-- Name: api_costs api_costs_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_costs
    ADD CONSTRAINT api_costs_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: application_drafts application_drafts_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.application_drafts
    ADD CONSTRAINT application_drafts_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: evaluation_attempts evaluation_attempts_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evaluation_attempts
    ADD CONSTRAINT evaluation_attempts_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: evaluations evaluations_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evaluations
    ADD CONSTRAINT evaluations_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_search job_search_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_search
    ADD CONSTRAINT job_search_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_sources job_sources_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_sources
    ADD CONSTRAINT job_sources_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_sources job_sources_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_sources
    ADD CONSTRAINT job_sources_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.sources(id);


--
-- Name: jobs jobs_first_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_first_source_id_fkey FOREIGN KEY (first_source_id) REFERENCES public.sources(id);


--
-- Name: mail_messages mail_messages_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mail_messages
    ADD CONSTRAINT mail_messages_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.runs(id);


--
-- Name: notification_jobs notification_jobs_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_jobs
    ADD CONSTRAINT notification_jobs_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: notification_jobs notification_jobs_notification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_jobs
    ADD CONSTRAINT notification_jobs_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.notifications(id) ON DELETE CASCADE;


--
-- Name: runs runs_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.runs
    ADD CONSTRAINT runs_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.sources(id);


--
-- PostgreSQL database dump complete
--

\unrestrict dbmate


--
-- Dbmate schema migrations
--

INSERT INTO public.schema_migrations (version) VALUES
    ('20261130120000'),
    ('20261130130000'),
    ('20261130140000'),
    ('20261201120000'),
    ('20261202120000'),
    ('20261202140000'),
    ('20261202160000'),
    ('20261203100000'),
    ('20261203140000'),
    ('20261207120000'),
    ('20261207140000'),
    ('20261207160000'),
    ('20261208100000'),
    ('20261208110000'),
    ('20261208120000'),
    ('20261208140000'),
    ('20261208160000'),
    ('20261209110000'),
    ('20261209150000'),
    ('20261209160000'),
    ('20261210100000'),
    ('20261215100000'),
    ('20261215110000'),
    ('20261215120000'),
    ('20261215130000'),
    ('20261219100000'),
    ('20261219150000'),
    ('20261220100000'),
    ('20261220110000'),
    ('20261221100000'),
    ('20261221120000'),
    ('20261222150000'),
    ('20261223100000'),
    ('20261223150000');
