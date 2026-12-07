-- migrate:up

-- market_survival: a day on which every posting at risk closed made ln(0)
-- fail inside the window sum (seen 2026-12-07); the CASE around the whole
-- expression came too late. Such a day sets the estimate to 0, as before.
CREATE OR REPLACE VIEW market_survival AS
WITH spans AS (
  SELECT source_id,
         closed,
         floor(entry_days) AS entry_day,
         CASE WHEN closed THEN greatest(1, ceil(end_days)) ELSE end_days END AS exit_day
  FROM market_lifetimes
), events AS (
  SELECT source_id, exit_day::integer AS day, count(*) AS closed
  FROM spans WHERE closed
  GROUP BY source_id, exit_day
), steps AS (
  SELECT e.source_id, e.day, e.closed,
         (SELECT count(*) FROM spans s
          WHERE s.source_id = e.source_id AND s.entry_day < e.day AND s.exit_day >= e.day) AS at_risk
  FROM events e
)
SELECT source_id,
       day,
       closed,
       at_risk,
       CASE WHEN bool_or(closed >= at_risk) OVER w THEN 0
            ELSE exp(sum(CASE WHEN closed < at_risk THEN ln(1 - closed::float8 / at_risk) END) OVER w) END AS still_online
FROM steps
WINDOW w AS (PARTITION BY source_id ORDER BY day);

-- Lifetimes follow the market statistics: sources kept out of them (the
-- company watchlist, Himalayas) are left out here too.
CREATE OR REPLACE VIEW market_lifetimes AS
SELECT js.id AS job_source_id,
       js.source_id,
       s.name AS source_name,
       js.job_id,
       js.gone_at IS NOT NULL AS closed,
       greatest(0, extract(epoch FROM js.first_seen_at - t.start_at) / 86400) AS entry_days,
       greatest(0, extract(epoch FROM t.end_at - t.start_at) / 86400) AS end_days
FROM job_sources js
JOIN sources s ON s.id = js.source_id
CROSS JOIN LATERAL (
  SELECT COALESCE(js.posted_at, js.first_seen_at) AS start_at,
         CASE WHEN js.gone_at IS NOT NULL THEN js.gone_at
              WHEN js.tracking_ended_at IS NOT NULL THEN js.tracking_ended_at
              ELSE greatest(js.status_checked_at, js.last_seen_at) END AS end_at
) t
WHERE s.gone_signal <> 'none'
  AND s.in_market_stats;

-- migrate:down

CREATE OR REPLACE VIEW market_lifetimes AS
SELECT js.id AS job_source_id,
       js.source_id,
       s.name AS source_name,
       js.job_id,
       js.gone_at IS NOT NULL AS closed,
       greatest(0, extract(epoch FROM js.first_seen_at - t.start_at) / 86400) AS entry_days,
       greatest(0, extract(epoch FROM t.end_at - t.start_at) / 86400) AS end_days
FROM job_sources js
JOIN sources s ON s.id = js.source_id
CROSS JOIN LATERAL (
  SELECT COALESCE(js.posted_at, js.first_seen_at) AS start_at,
         CASE WHEN js.gone_at IS NOT NULL THEN js.gone_at
              WHEN js.tracking_ended_at IS NOT NULL THEN js.tracking_ended_at
              ELSE greatest(js.status_checked_at, js.last_seen_at) END AS end_at
) t
WHERE s.gone_signal <> 'none';


CREATE OR REPLACE VIEW market_survival AS
WITH spans AS (
  SELECT source_id,
         closed,
         floor(entry_days) AS entry_day,
         CASE WHEN closed THEN greatest(1, ceil(end_days)) ELSE end_days END AS exit_day
  FROM market_lifetimes
), events AS (
  SELECT source_id, exit_day::integer AS day, count(*) AS closed
  FROM spans WHERE closed
  GROUP BY source_id, exit_day
), steps AS (
  SELECT e.source_id, e.day, e.closed,
         (SELECT count(*) FROM spans s
          WHERE s.source_id = e.source_id AND s.entry_day < e.day AND s.exit_day >= e.day) AS at_risk
  FROM events e
)
SELECT source_id,
       day,
       closed,
       at_risk,
       CASE WHEN bool_or(closed >= at_risk) OVER w THEN 0
            ELSE exp(sum(ln(1 - closed::float8 / at_risk)) OVER w) END AS still_online
FROM steps
WINDOW w AS (PARTITION BY source_id ORDER BY day);
