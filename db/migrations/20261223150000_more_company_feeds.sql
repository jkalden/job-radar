-- migrate:up

-- Five more systems have a reader (src/lib/company-feeds.js), and employers from
-- the agent search's list join the watchlist with their own origin.
ALTER TABLE companies
  DROP CONSTRAINT companies_ats_check,
  ADD CONSTRAINT companies_ats_check CHECK (ats IN ('personio', 'greenhouse', 'ashby', 'recruitee',
    'softgarden', 'teamtailor', 'dvinci', 'workable', 'lever', 'careers')),
  DROP CONSTRAINT companies_origin_check,
  ADD CONSTRAINT companies_origin_check CHECK (origin IN ('seed', 'found', 'agent'));

-- Teamtailor pages read as career pages so far move to the feed. Their old source
-- rows end here, else a posting missing from the feed would stay open forever.
WITH moved AS (
  UPDATE companies
  SET ats = 'teamtailor', ats_slug = substring(feed_url FROM '^https://([^/]+)\.teamtailor\.com/'),
      feed_url = 'https://' || substring(feed_url FROM '^https://([^/]+)\.teamtailor\.com/') || '.teamtailor.com/jobs.rss?per_page=200',
      first_fetch_at = NULL, last_error = NULL
  WHERE ats = 'careers' AND feed_url ~ '^https://[^/]+\.teamtailor\.com/'
  RETURNING id
)
UPDATE job_sources js SET gone_at = now()
FROM moved
WHERE js.source_id = 'watchlist' AND js.gone_at IS NULL AND starts_with(js.source_job_id, 'careers:' || moved.id || ':');

-- jobs.lever.co keeps AI crawlers out (robots.txt): its pages are never fetched.
UPDATE companies SET ats = NULL, ats_slug = NULL, feed_url = NULL, status = 'no_feed', last_error = NULL
WHERE ats = 'careers' AND feed_url ~ '^https://jobs\.(eu\.)?lever\.co/';

-- migrate:down

UPDATE companies SET ats = NULL, ats_slug = NULL, feed_url = NULL, status = 'no_feed'
WHERE ats IN ('softgarden', 'teamtailor', 'dvinci', 'workable', 'lever');
UPDATE companies SET origin = 'found' WHERE origin = 'agent';
ALTER TABLE companies
  DROP CONSTRAINT companies_ats_check,
  ADD CONSTRAINT companies_ats_check CHECK (ats IN ('personio', 'greenhouse', 'ashby', 'recruitee', 'careers')),
  DROP CONSTRAINT companies_origin_check,
  ADD CONSTRAINT companies_origin_check CHECK (origin IN ('seed', 'found'));
