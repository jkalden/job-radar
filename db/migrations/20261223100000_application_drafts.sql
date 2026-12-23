-- migrate:up

-- Package H (2026-12-23): one cover letter draft per posting, written by
-- 09 Score Jobs after the scoring, shown and edited on the page of workflow 14.
--   writing   claimed by a run, the model call is on its way
--   ready     draft holds the checked answer (src/lib/draft.js)
--   failed    no usable answer; claimed again, at most three attempts in all
--   declined  the model saw text in the posting aimed at an AI: never again
CREATE TABLE application_drafts (
  posting_key text PRIMARY KEY,
  job_id      bigint NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'writing' CHECK (status IN ('writing', 'ready', 'failed', 'declined')),
  attempts    integer NOT NULL DEFAULT 1,
  claimed_at  timestamptz NOT NULL DEFAULT now(),
  draft       jsonb,
  CHECK ((status = 'ready') = (draft IS NOT NULL))
);

ALTER TABLE api_costs
  DROP CONSTRAINT api_costs_purpose_check,
  ADD CONSTRAINT api_costs_purpose_check CHECK (purpose IN ('discovery', 'posting_lookup', 'agent_page', 'application_draft'));

-- Claims the postings to write a draft for and returns their job ids, newest
-- scoring first. Claiming before the model call keeps two overlapping runs
-- (09 starts at :30 and :50) from paying for the same draft twice.
-- New means scored in the last 48 hours: switching the drafts on writes none
-- for the backlog, which would use up the day's drafts before new Treffer come.
CREATE FUNCTION claim_drafts(p_min_fit integer, p_per_day integer, p_budget_usd numeric)
RETURNS SETOF bigint
LANGUAGE plpgsql AS $$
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

-- migrate:down

DROP FUNCTION claim_drafts(integer, integer, numeric);
DROP TABLE application_drafts;
DELETE FROM api_costs WHERE purpose = 'application_draft';
ALTER TABLE api_costs
  DROP CONSTRAINT api_costs_purpose_check,
  ADD CONSTRAINT api_costs_purpose_check CHECK (purpose IN ('discovery', 'posting_lookup', 'agent_page'));
