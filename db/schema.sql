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
        fit                     = (v_eval->>'fit')::smallint,
        remote_share            = v_eval->>'remote_share',
        work_focus              = v_eval->>'work_focus',
        salary_at_least_50k_eur = v_eval->>'salary_at_least_50k_eur',
        key_requirements        = jsonb_text_array(v_eval->'key_requirements'),
        skill_tags              = jsonb_text_array(v_eval->'skill_tags'),
        reason                  = v_eval->>'reason',
        confidence              = v_eval->>'confidence',
        injection_suspected     = (v_eval->>'injection_suspected')::boolean,
        doubts                  = jsonb_text_array(v_final->'doubts'),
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
  END IF;

  INSERT INTO job_sources (job_id, source_id, source_job_id, url)
  VALUES (v_job_id, job->>'source', job->>'source_job_id', job->>'url')
  ON CONFLICT (source_id, source_job_id) DO UPDATE
    SET last_seen_at = now(), gone_at = NULL, url = EXCLUDED.url;

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: app_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_settings (
    key text NOT NULL,
    value text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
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
    CONSTRAINT evaluations_fit_check CHECK (((fit >= 1) AND (fit <= 10))),
    CONSTRAINT evaluations_outcome_check CHECK ((outcome = ANY (ARRAY['rules_rejected'::text, 'rules_passed'::text, 'model_scored'::text, 'unclear'::text])))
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
    CONSTRAINT jobs_check CHECK ((last_seen_at >= first_seen_at)),
    CONSTRAINT jobs_employment_type_check CHECK ((employment_type = ANY (ARRAY['permanent'::text, 'fixed_term'::text, 'freelance'::text, 'internship'::text, 'working_student'::text, 'other'::text, 'unknown'::text]))),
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
    CONSTRAINT notifications_kind_check CHECK ((kind = ANY (ARRAY['morning_digest'::text, 'weekly_report'::text])))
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
-- Name: sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sources (
    id text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    gone_signal text NOT NULL,
    homepage_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sources_gone_signal_check CHECK ((gone_signal = ANY (ARRAY['missing_from_list'::text, 'status_endpoint'::text, 'none'::text]))),
    CONSTRAINT sources_kind_check CHECK ((kind = ANY (ARRAY['api'::text, 'mail'::text])))
);


--
-- Name: app_settings app_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_settings
    ADD CONSTRAINT app_settings_pkey PRIMARY KEY (key);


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
-- Name: notification_jobs notification_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_jobs
    ADD CONSTRAINT notification_jobs_pkey PRIMARY KEY (notification_id, job_id);


--
-- Name: notifications notifications_kind_period_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_kind_period_date_key UNIQUE (kind, period_date);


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
-- Name: notification_jobs_job_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_jobs_job_idx ON public.notification_jobs USING btree (job_id);


--
-- Name: runs_execution_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX runs_execution_idx ON public.runs USING btree (n8n_execution_id) WHERE (status = 'running'::text);


--
-- Name: runs_source_started_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX runs_source_started_idx ON public.runs USING btree (source_id, started_at DESC);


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
    ('20261202160000');
