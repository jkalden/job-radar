-- migrate:up

-- pgvector: the postgres image is pgvector/pgvector (see docker-compose.yml).
CREATE EXTENSION IF NOT EXISTS vector;

-- What the search compares for each job: title plus the requirements cut
-- out of the description (src/lib/requirements.js), as an embedding and as
-- a full-text index. One row per job; rebuilt when the model changes.
-- No vector index on purpose: a few thousand rows are scanned exactly in
-- milliseconds, and an approximate index would make the measured ranking
-- depend on index parameters.
CREATE TABLE job_search (
  job_id             bigint PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
  model              text NOT NULL,
  match_text         text NOT NULL,
  -- Lower-cased, umlauts spelled out (ae, oe, ue, ss), accents dropped:
  -- the same folding as the market scope, so search terms match both spellings.
  fts_text           text NOT NULL,
  fts                tsvector GENERATED ALWAYS AS (to_tsvector('simple', fts_text)) STORED,
  requirements_found boolean NOT NULL,
  embedding          vector(384) NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX job_search_fts_idx ON job_search USING gin (fts);

-- The reference side of the search: the profile text from config/profile.json
-- as a query embedding, plus the search terms for the full-text ranking.
-- A new row whenever the text, the terms or the model change; the newest row
-- is the current profile.
CREATE TABLE search_profiles (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  model        text NOT NULL,
  profile_hash text NOT NULL,
  query_text   text NOT NULL,
  search_terms text[] NOT NULL,
  embedding    vector(384) NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (model, profile_hash)
);

-- migrate:down

DROP TABLE search_profiles;
DROP TABLE job_search;
DROP EXTENSION IF EXISTS vector;
