-- migrate:up

-- Addendum 4 (2026-12-09), part B: what the candidate did with a posting,
-- set by hand on the local job list (workflow 14). NULL means open. The
-- status belongs to the posting, so db/queries/save-application-status.sql
-- writes it to every job with the same posting_key. Only the current state
-- is kept, no history.
ALTER TABLE jobs
  ADD COLUMN application_status    text CHECK (application_status IN ('beworben', 'gespraech', 'angebot', 'absage', 'kein_interesse')),
  ADD COLUMN application_status_at timestamptz,
  ADD CONSTRAINT jobs_application_status_at_check CHECK ((application_status IS NULL) = (application_status_at IS NULL));

-- migrate:down

ALTER TABLE jobs
  DROP CONSTRAINT jobs_application_status_at_check,
  DROP COLUMN application_status_at,
  DROP COLUMN application_status;
