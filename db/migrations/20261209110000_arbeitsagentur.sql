-- migrate:up

-- Saved-search mails of the Bundesagentur für Arbeit (stage 8). Like LinkedIn
-- and StepStone, the source only exists through its mails, so it is not
-- expected to report every day.
INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats, remove_expired, expected)
VALUES ('arbeitsagentur', 'Bundesagentur', 'mail', 'none', 'https://www.arbeitsagentur.de', false, false, false)
ON CONFLICT (id) DO NOTHING;

-- migrate:down

DELETE FROM sources WHERE id = 'arbeitsagentur';
