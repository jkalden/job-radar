-- Postgres node "Save profile": stores one embedding per search text when the
-- text, the search terms or the model changed. Always returns one row.
-- $1: model, $2: search texts as JSON array, $3: search terms as JSON array,
-- $4: one vector "[...]" per search text, as JSON array in the same order
WITH input AS (
  SELECT t.text, v.vector
  FROM jsonb_array_elements_text($2::jsonb) WITH ORDINALITY AS t (text, i)
  JOIN jsonb_array_elements($4::jsonb) WITH ORDINALITY AS v (vector, i) USING (i)
), saved AS (
  INSERT INTO search_profiles (model, profile_hash, query_text, search_terms, embedding)
  SELECT $1, md5(input.text || chr(10) || $3), input.text,
         ARRAY(SELECT jsonb_array_elements_text($3::jsonb)), input.vector::text::vector
  FROM input
  ON CONFLICT (model, profile_hash) DO NOTHING
  RETURNING id
)
SELECT $1::text AS model, (SELECT count(*) FROM saved)::integer AS profile_changed;
