-- migrate:up

-- The fields of the daily recommendation (07.12.): what the model read in the
-- posting, and the hard criteria it clearly contradicts (src/lib/scoring-schema.js,
-- hardExclusions). A job with exclusions is never recommended, whatever its fit.
ALTER TABLE evaluations
  ADD COLUMN remote_evidence         text,
  ADD COLUMN client_contact          text,
  ADD COLUMN training_share          text,
  ADD COLUMN years_experience        text,
  ADD COLUMN salary_max_eur_per_year integer,
  ADD COLUMN schedule                text,
  ADD COLUMN contract                text,
  ADD COLUMN open_points             text[] NOT NULL DEFAULT '{}',
  ADD COLUMN exclusions              text[] NOT NULL DEFAULT '{}';

-- Sources the radar expects to run every day. The digest names any of them
-- without a successful run in the last 26 hours, so a silent failure shows.
ALTER TABLE sources ADD COLUMN expected boolean NOT NULL DEFAULT false;
UPDATE sources SET expected = true WHERE id IN ('arbeitnow', 'jobicy', 'personio');

-- Daily digest time moves to 08:00, so that scoring (07:30) has finished.
UPDATE app_settings SET value = '08:00' WHERE key = 'digest_time';

CREATE OR REPLACE FUNCTION record_scoring(payload jsonb) RETURNS TABLE (job_id bigint, decision text, final_saved boolean)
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
        remote_evidence         = v_eval->>'remote_evidence',
        client_contact          = v_eval->>'client_contact',
        training_share          = v_eval->>'training_share',
        years_experience        = v_eval->>'years_experience',
        salary_max_eur_per_year = (v_eval->>'salary_max_eur_per_year')::integer,
        schedule                = v_eval->>'schedule',
        contract                = v_eval->>'contract',
        open_points             = jsonb_text_array(v_eval->'open_points'),
        exclusions              = jsonb_text_array(v_final->'exclusions'),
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

CREATE OR REPLACE FUNCTION record_scoring(payload jsonb) RETURNS TABLE (job_id bigint, decision text, final_saved boolean)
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

UPDATE app_settings SET value = '07:30' WHERE key = 'digest_time';
ALTER TABLE sources DROP COLUMN expected;
ALTER TABLE evaluations
  DROP COLUMN remote_evidence, DROP COLUMN client_contact, DROP COLUMN training_share,
  DROP COLUMN years_experience, DROP COLUMN salary_max_eur_per_year, DROP COLUMN schedule,
  DROP COLUMN contract, DROP COLUMN open_points, DROP COLUMN exclusions;
