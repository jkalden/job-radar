-- Postgres node "Save embeddings", once per embedder request.
-- $1: rows as JSON array from "Unpack embeddings":
--     [{ job_id, model, match_text, fts_text, requirements_found, embedding: "[...]" }]
INSERT INTO job_search (job_id, model, match_text, fts_text, requirements_found, embedding)
SELECT r.job_id, r.model, r.match_text, r.fts_text, r.requirements_found, r.embedding::vector
FROM jsonb_to_recordset($1::jsonb)
  AS r (job_id bigint, model text, match_text text, fts_text text, requirements_found boolean, embedding text)
ON CONFLICT (job_id) DO UPDATE
  SET model = EXCLUDED.model,
      match_text = EXCLUDED.match_text,
      fts_text = EXCLUDED.fts_text,
      requirements_found = EXCLUDED.requirements_found,
      embedding = EXCLUDED.embedding,
      created_at = now()
RETURNING job_id;
