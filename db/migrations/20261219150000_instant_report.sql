-- migrate:up

-- The instant report (plan addendum 8) goes out several times a day; the
-- morning digest stays once a day and the weekly report once a week.
ALTER TABLE notifications
  DROP CONSTRAINT notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('morning_digest', 'weekly_report', 'instant_report')),
  DROP CONSTRAINT notifications_kind_period_date_key;
CREATE UNIQUE INDEX notifications_once_per_period_idx ON notifications (kind, period_date) WHERE kind <> 'instant_report';

-- migrate:down

-- The radar forgets what it reported instantly: the next digest lists it again.
DELETE FROM notifications WHERE kind = 'instant_report';
DROP INDEX notifications_once_per_period_idx;
ALTER TABLE notifications
  ADD CONSTRAINT notifications_kind_period_date_key UNIQUE (kind, period_date),
  DROP CONSTRAINT notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('morning_digest', 'weekly_report'));
