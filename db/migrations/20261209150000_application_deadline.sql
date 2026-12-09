-- migrate:up

-- Addendum 4 (2026-12-09), part A: the application deadline as the radar
-- resolved it from the model's answer (src/lib/classify.js). NULL when the
-- posting names none, and for every job scored before this column existed.
ALTER TABLE evaluations ADD COLUMN application_deadline date;

CREATE OR REPLACE FUNCTION record_scoring(payload jsonb) RETURNS TABLE(job_id bigint, decision text, final_saved boolean)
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

-- migrate:down

CREATE OR REPLACE FUNCTION record_scoring(payload jsonb) RETURNS TABLE(job_id bigint, decision text, final_saved boolean)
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
        cost_usd                = (SELECT COALESCE(sum(ea.cost_usd), 0)
                                   FROM evaluation_attempts ea WHERE ea.job_id = v_job_id),
        scored_at               = now()
    WHERE ev.job_id = v_job_id AND ev.outcome = 'rules_passed';
    v_saved := FOUND;
  END IF;

  RETURN QUERY SELECT v_job_id, payload->>'decision', v_saved;
END
$$;

ALTER TABLE evaluations DROP COLUMN application_deadline;
