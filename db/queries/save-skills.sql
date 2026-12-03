-- Postgres node "Save skills" in 04 Process New Jobs, once per chunk.
-- $1: [{ job_id, skills: [...], skills_version }] from "Tag skills"
WITH r AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS r (job_id bigint, skills jsonb, skills_version text)
), saved AS (
  UPDATE jobs j
  SET skills = ARRAY(SELECT jsonb_array_elements_text(r.skills)),
      skills_version = r.skills_version
  FROM r
  WHERE j.id = r.job_id
  RETURNING j.id
)
SELECT count(*) AS tagged FROM saved;
