-- Postgres node "Save profile": stores the profile embedding when the text,
-- the search terms or the model changed. Always returns one row.
-- $1: model, $2: query text, $3: search terms as JSON array, $4: vector "[...]"
WITH saved AS (
  INSERT INTO search_profiles (model, profile_hash, query_text, search_terms, embedding)
  VALUES ($1, md5($2 || chr(10) || $3), $2,
          ARRAY(SELECT jsonb_array_elements_text($3::jsonb)), $4::vector)
  ON CONFLICT (model, profile_hash) DO NOTHING
  RETURNING id
)
SELECT $1::text AS model, (SELECT count(*) FROM saved)::integer AS profile_changed;
