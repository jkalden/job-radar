-- migrate:up

-- Who set a relevance mark (2026-12-15): "agent" pre-filled from the agent job
-- list (npm run relevance -- prefill), "jens" by hand on the job list or by import.
-- A mark by hand is never overwritten by the agent list.
ALTER TABLE jobs
  ADD COLUMN relevance_source text CHECK (relevance_source IN ('agent', 'jens'));
UPDATE jobs SET relevance_source = 'jens' WHERE relevance IS NOT NULL;
ALTER TABLE jobs
  ADD CONSTRAINT jobs_relevance_source_check2 CHECK ((relevance IS NULL) = (relevance_source IS NULL));

-- One row per measurement day (npm run measure), for the trend in the weekly report.
CREATE TABLE measurement_history (
  measured_on date PRIMARY KEY,
  measurement jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- migrate:down

DROP TABLE measurement_history;
ALTER TABLE jobs DROP CONSTRAINT jobs_relevance_source_check2;
ALTER TABLE jobs DROP COLUMN relevance_source;
