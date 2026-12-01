-- migrate:up

-- Stage 3: the models join the chain. A job's evaluation goes from
-- 'rules_passed' to 'model_scored' or 'unclear', exactly once.
ALTER TABLE evaluations DROP CONSTRAINT evaluations_outcome_check;
ALTER TABLE evaluations ADD CONSTRAINT evaluations_outcome_check
  CHECK (outcome IN ('rules_rejected', 'rules_passed', 'model_scored', 'unclear'));

ALTER TABLE evaluations
  ADD COLUMN decided_by_model        text,
  ADD COLUMN fit                     smallint CHECK (fit BETWEEN 1 AND 10),
  ADD COLUMN remote_share            text,
  ADD COLUMN work_focus              text,
  ADD COLUMN salary_at_least_50k_eur text,
  ADD COLUMN key_requirements        text[] NOT NULL DEFAULT '{}',
  ADD COLUMN skill_tags              text[] NOT NULL DEFAULT '{}',
  ADD COLUMN reason                  text,
  ADD COLUMN confidence              text,
  ADD COLUMN injection_suspected     boolean,
  -- Why the chain did not trust an answer, e.g. 'haiku:low_confidence'
  ADD COLUMN doubts                  text[] NOT NULL DEFAULT '{}',
  -- Sum of all attempts for this job, in USD
  ADD COLUMN cost_usd                numeric(12, 8) NOT NULL DEFAULT 0,
  ADD COLUMN scored_at               timestamptz;

-- Every single model call, including failed ones: what it cost and how it ended.
CREATE TABLE evaluation_attempts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id        bigint NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  step          text NOT NULL CHECK (step IN ('haiku', 'sonnet')),
  model         text,
  status        text NOT NULL CHECK (status IN ('ok', 'invalid', 'refused', 'truncated', 'api_error')),
  stop_reason   text,
  problems      text[] NOT NULL DEFAULT '{}',
  input_tokens  integer,
  output_tokens integer,
  cost_usd      numeric(12, 8),
  evaluation    jsonb,
  -- The model's text answer, shortened. Only for finding out why an answer was invalid.
  raw_text      text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX evaluation_attempts_job_idx ON evaluation_attempts (job_id);
CREATE INDEX evaluation_attempts_created_idx ON evaluation_attempts (created_at);

-- Stores one model call and, when the chain has decided, the final result.
-- Payload: the `record` field built by src/lib/scoring-flow.js:
--   { job_id, decision, attempt: {...}, final: null | { outcome, step, model, evaluation, doubts } }
-- The final result is only written while the job is still 'rules_passed':
-- a job is never evaluated twice, even if two runs overlap.
CREATE FUNCTION record_scoring(payload jsonb) RETURNS TABLE (job_id bigint, decision text, final_saved boolean)
LANGUAGE plpgsql AS $$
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

-- migrate:down

DROP FUNCTION record_scoring(jsonb);
DROP TABLE evaluation_attempts;
UPDATE evaluations SET outcome = 'rules_passed' WHERE outcome IN ('model_scored', 'unclear');
ALTER TABLE evaluations
  DROP COLUMN decided_by_model,
  DROP COLUMN fit,
  DROP COLUMN remote_share,
  DROP COLUMN work_focus,
  DROP COLUMN salary_at_least_50k_eur,
  DROP COLUMN key_requirements,
  DROP COLUMN skill_tags,
  DROP COLUMN reason,
  DROP COLUMN confidence,
  DROP COLUMN injection_suspected,
  DROP COLUMN doubts,
  DROP COLUMN cost_usd,
  DROP COLUMN scored_at;
ALTER TABLE evaluations DROP CONSTRAINT evaluations_outcome_check;
ALTER TABLE evaluations ADD CONSTRAINT evaluations_outcome_check
  CHECK (outcome IN ('rules_rejected', 'rules_passed'));
