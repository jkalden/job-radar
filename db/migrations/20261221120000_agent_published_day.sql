-- migrate:up

-- The day the agent search's list gives as the posting's publication
-- (column veroeffentlicht, addendum 8). A day without a time; only the agent
-- import sets it, and a later list never moves it later.
ALTER TABLE job_sources ADD COLUMN published_on date;

-- First signal of a posting (plan addendum 8): the arrival of the alert mail
-- (stored as posted_at), the day the agent search's list says the posting was
-- published (from 00:00 in the radar's time zone, when before the import),
-- else the first time a source listed the posting; the earliest one of all
-- variants (posting_key) first seen in the 14 days before p_as_of. One
-- definition for the instant report and morning digest (digest-jobs.sql), the
-- job list (jobs-page.sql) and posting_speed.
-- basis says how the signal came about: 'mail' (mail arrival, not the
-- posting's publication), 'agent_day' (publication day from the agent
-- search's list: only the day is known), 'agent' (import of the agent search's
-- list) or 'feed' (first fetch of a feed, API or career page).
CREATE OR REPLACE FUNCTION first_signal(p_posting_key text, p_as_of timestamptz DEFAULT now())
RETURNS TABLE (signal_at timestamptz, basis text)
LANGUAGE sql STABLE AS $$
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

-- One row of the agent import (scripts/lib/agent-import.mjs):
--   { posting, posting_key, source_job_id, agent_fit, published_on, page: { found, problems, closed } }, or
--   { job_id, source_job_id, agent_fit, published_on } for a posting an earlier import already stored.
CREATE OR REPLACE FUNCTION import_agent_posting(r jsonb) RETURNS TABLE (job_id bigint, is_new boolean)
LANGUAGE plpgsql AS $$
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

-- migrate:down

CREATE OR REPLACE FUNCTION import_agent_posting(r jsonb) RETURNS TABLE (job_id bigint, is_new boolean)
LANGUAGE plpgsql AS $$
DECLARE
  v_job_id bigint := (r->>'job_id')::bigint;
  v_is_new boolean := false;
BEGIN
  IF r ? 'posting' THEN
    SELECT s.job_id, s.is_new INTO v_job_id, v_is_new FROM store_posting(r->'posting') AS s;
    UPDATE jobs j SET posting_key = r->>'posting_key' WHERE j.id = v_job_id AND j.posting_key IS NULL;
    IF r ? 'page' THEN
      INSERT INTO api_costs (purpose, problems, found, job_id)
      VALUES ('agent_page', jsonb_text_array(r->'page'->'problems'), (r->'page'->>'found')::integer, v_job_id);
      IF v_is_new AND (r->'page'->>'closed')::boolean THEN
        UPDATE jobs j SET gone_at = now() WHERE j.id = v_job_id;
      END IF;
    END IF;
  END IF;
  IF r->>'agent_fit' IS NOT NULL THEN
    UPDATE jobs j SET agent_fit = (r->>'agent_fit')::numeric
    WHERE j.id = v_job_id
       OR j.posting_key = (SELECT own.posting_key FROM jobs own WHERE own.id = v_job_id);
  END IF;
  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;

CREATE OR REPLACE FUNCTION first_signal(p_posting_key text, p_as_of timestamptz DEFAULT now())
RETURNS TABLE (signal_at timestamptz, basis text)
LANGUAGE sql STABLE AS $$
  SELECT seen.at, seen.basis
  FROM jobs v
  JOIN job_sources js ON js.job_id = v.id
  JOIN sources s ON s.id = js.source_id
  CROSS JOIN LATERAL (SELECT CASE WHEN s.kind = 'mail' THEN COALESCE(js.posted_at, js.first_seen_at)
                                  ELSE js.first_seen_at END AS at,
                             CASE WHEN s.kind = 'mail' THEN 'mail'
                                  WHEN s.id = 'agent' THEN 'agent'
                                  ELSE 'feed' END AS basis) seen
  WHERE v.posting_key = p_posting_key
    AND v.first_seen_at > p_as_of - interval '14 days'
    AND js.first_seen_at <= p_as_of
  ORDER BY seen.at, seen.basis
  LIMIT 1
$$;

ALTER TABLE job_sources DROP COLUMN published_on;
