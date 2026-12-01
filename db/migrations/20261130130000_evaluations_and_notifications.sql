-- migrate:up

-- The result of the scoring chain: exactly one row per job, so no job is
-- evaluated twice. Stage 2 only knows the rule outcomes; the model fields
-- come with a later migration.
CREATE TABLE evaluations (
  job_id       bigint PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
  outcome      text NOT NULL CHECK (outcome IN ('rules_rejected', 'rules_passed')),
  -- [{ "rule": "...", "detail": "..." }], empty when the rules passed
  rule_reasons jsonb NOT NULL DEFAULT '[]',
  evaluated_at timestamptz NOT NULL DEFAULT now()
);

-- What was sent to Telegram. One digest per day: this is how the workflow
-- knows after a restart whether today's digest is still missing.
CREATE TABLE notifications (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('morning_digest', 'weekly_report')),
  period_date date NOT NULL,
  job_count   integer NOT NULL DEFAULT 0,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, period_date)
);

-- Which jobs a notification contained, so no job is reported twice.
CREATE TABLE notification_jobs (
  notification_id bigint NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
  job_id          bigint NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  PRIMARY KEY (notification_id, job_id)
);

CREATE INDEX notification_jobs_job_idx ON notification_jobs (job_id);

-- Settings that must not end up in a workflow export, e.g. the Telegram chat id.
CREATE TABLE app_settings (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO app_settings (key, value)
VALUES ('timezone', 'Europe/Berlin'),
       ('digest_time', '07:30');

-- migrate:down

DROP TABLE app_settings;
DROP TABLE notification_jobs;
DROP TABLE notifications;
DROP TABLE evaluations;
