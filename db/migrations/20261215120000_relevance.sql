-- migrate:up

-- The candidate's own verdict on a posting, set on the job list (2026-12-15):
-- "ja" relevant, "nein" not relevant. The weekly report turns it into the
-- precision of the top 20 Treffer/Prüffälle and of all Prüffälle.
ALTER TABLE jobs
  ADD COLUMN relevance    text CHECK (relevance IN ('ja', 'nein')),
  ADD COLUMN relevance_at timestamptz;

-- migrate:down

ALTER TABLE jobs DROP COLUMN relevance_at, DROP COLUMN relevance;
