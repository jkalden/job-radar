-- migrate:up

-- Job alert mails (stage 7/8). The postings belong to their provider, so the
-- digest says "via LinkedIn" / "via StepStone"; the runs of 12 Fetch Alert
-- Mails have their own source 'gmail', so a failed mailbox check (expired
-- Google access) shows up in the digest like any failed source.
-- Alerts give no signal when a posting closes: gone_signal 'none', and they
-- stay out of the market statistics (a sample chosen by the alert searches).
INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats, remove_expired, expected)
VALUES ('linkedin', 'LinkedIn', 'mail', 'none', 'https://www.linkedin.com', false, false, false),
       ('stepstone', 'StepStone', 'mail', 'none', 'https://www.stepstone.de', false, false, false),
       ('gmail', 'Alert-Mails', 'mail', 'none', NULL, false, false, true)
ON CONFLICT (id) DO NOTHING;

-- Every mail the radar has read once. n8n may not change the mailbox (read
-- only access), so this table is what keeps a mail from being read twice.
-- No subject, sender or content is kept here.
CREATE TABLE mail_messages (
  message_id        text PRIMARY KEY,
  provider          text,
  kind              text NOT NULL CHECK (kind IN ('alert', 'ignored', 'unknown')),
  received_at       timestamptz,
  postings          integer NOT NULL DEFAULT 0,
  postings_in_scope integer NOT NULL DEFAULT 0,
  problems          text[] NOT NULL DEFAULT '{}',
  run_id            bigint REFERENCES runs (id),
  processed_at      timestamptz NOT NULL DEFAULT now()
);

-- migrate:down

DROP TABLE mail_messages;
DELETE FROM runs WHERE source_id = 'gmail';
DELETE FROM sources WHERE id = 'gmail';
DELETE FROM sources s WHERE s.id IN ('linkedin', 'stepstone')
  AND NOT EXISTS (SELECT 1 FROM job_sources js WHERE js.source_id = s.id);
