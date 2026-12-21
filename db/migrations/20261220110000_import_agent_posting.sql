-- migrate:up

-- One row of the agent import (scripts/lib/agent-import.mjs):
--   { posting, posting_key, agent_fit, page: { found, problems, closed } }, or
--   { job_id, agent_fit } for a posting an earlier import already stored.
CREATE FUNCTION import_agent_posting(r jsonb) RETURNS TABLE (job_id bigint, is_new boolean)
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

DROP FUNCTION import_agent_posting(jsonb);
