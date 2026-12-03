-- migrate:up

-- Jobicy (https://jobicy.com/jobs-rss-feed): remote jobs of the last 7 days.
-- Terms: credit Jobicy with a link to the listing, poll at most hourly and
-- not at minute 00; storing and AI analysis are allowed. A posting that leaves
-- the 7-day feed can still be open, so "gone" comes from the status endpoint.
INSERT INTO sources (id, name, kind, gone_signal, homepage_url)
VALUES ('jobicy', 'Jobicy', 'api', 'status_endpoint', 'https://jobicy.com')
ON CONFLICT (id) DO NOTHING;

-- migrate:down

DELETE FROM sources WHERE id = 'jobicy';
