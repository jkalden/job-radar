-- migrate:up

-- Stage 10: market tracking and the weekly report.

-- Arbeitnow gives no usable "gone" signal. Its list holds about a week of
-- postings on ~20 pages; we read the newest 6, and reading the whole list in
-- one go runs into Cloudflare's bot protection (seen 2026-12-03). A posting
-- missing from our pages has usually just moved further back, so lifetimes
-- are not measured for Arbeitnow.
UPDATE sources SET gone_signal = 'none' WHERE id = 'arbeitnow';

-- Per source row:
--   posted_at          the source's own publication date (lifetimes start here)
--   status_checked_at  last time a status endpoint called it open
--   tracking_ended_at  we stopped watching without seeing a close (too old to
--                      check); the lifetime statistics treat it as censored
ALTER TABLE job_sources
  ADD COLUMN posted_at timestamptz,
  ADD COLUMN status_checked_at timestamptz,
  ADD COLUMN tracking_ended_at timestamptz;

UPDATE job_sources js
SET posted_at = j.posted_at
FROM jobs j
WHERE j.id = js.job_id AND j.first_source_id = js.source_id;

-- Skills from config/skills.json (src/lib/skills.js). skills_version is a
-- fingerprint of the dictionary: a changed dictionary re-tags every job.
ALTER TABLE jobs
  ADD COLUMN skills text[],
  ADD COLUMN skills_version text;

-- weekly_report_time: local time on Mondays. market_start: the first week the
-- statistics cover (the first Monday with all API sources in place).
INSERT INTO app_settings (key, value) VALUES
  ('weekly_report_time', '07:45'),
  ('market_start', '2026-11-30')
ON CONFLICT (key) DO NOTHING;

-- Same as before, plus: the source row keeps its own publication date, and a
-- posting seen again is watched again.
CREATE OR REPLACE FUNCTION upsert_job(job jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_job_id bigint;
  v_is_new boolean := false;
BEGIN
  SELECT js.job_id INTO v_job_id
  FROM job_sources js
  WHERE js.source_id = job->>'source'
    AND js.source_job_id = job->>'source_job_id';

  IF v_job_id IS NULL THEN
    INSERT INTO jobs (dedupe_key, company, title, location, remote_model, employment_type,
                      salary_min, salary_max, salary_currency, salary_period,
                      url, description, tags, scope_keywords, posted_at, first_source_id)
    VALUES (job->>'dedupe_key',
            job->>'company',
            job->>'title',
            job->>'location',
            COALESCE(job->>'remote_model', 'unknown'),
            COALESCE(job->>'employment_type', 'unknown'),
            (job->>'salary_min')::integer,
            (job->>'salary_max')::integer,
            job->>'salary_currency',
            job->>'salary_period',
            job->>'url',
            COALESCE(job->>'description', ''),
            jsonb_text_array(job->'tags'),
            jsonb_text_array(job->'scope_keywords'),
            (job->>'posted_at')::timestamptz,
            job->>'source')
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id INTO v_job_id;

    IF v_job_id IS NOT NULL THEN
      v_is_new := true;
    ELSE
      SELECT j.id INTO v_job_id FROM jobs j WHERE j.dedupe_key = job->>'dedupe_key';
    END IF;
  END IF;

  IF NOT v_is_new THEN
    UPDATE jobs j SET last_seen_at = now(), gone_at = NULL WHERE j.id = v_job_id;
  END IF;

  INSERT INTO job_sources (job_id, source_id, source_job_id, url, posted_at)
  VALUES (v_job_id, job->>'source', job->>'source_job_id', job->>'url', (job->>'posted_at')::timestamptz)
  ON CONFLICT (source_id, source_job_id) DO UPDATE
    SET last_seen_at = now(),
        gone_at = NULL,
        tracking_ended_at = NULL,
        url = EXCLUDED.url,
        posted_at = COALESCE(job_sources.posted_at, EXCLUDED.posted_at);

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;

-- ---------------------------------------------------------------------------
-- Views for the weekly report. Weeks are calendar weeks (Monday start) in the
-- configured time zone, by the source's publication date: a feed that reaches
-- 7 days back fills last week completely, whenever we first read it.

-- One row per posting on a source (a job listed on two sources: two rows).
CREATE VIEW market_postings AS
SELECT js.source_id,
       s.name AS source_name,
       js.job_id,
       date_trunc('week', COALESCE(js.posted_at, js.first_seen_at) AT TIME ZONE tz.value)::date AS week_start,
       j.remote_model
FROM job_sources js
JOIN jobs j ON j.id = js.job_id
JOIN sources s ON s.id = js.source_id
CROSS JOIN (SELECT value FROM app_settings WHERE key = 'timezone') tz;

-- One row per job, in the week of its earliest posting.
CREATE VIEW market_jobs AS
SELECT j.id AS job_id,
       p.week_start,
       p.source_count,
       j.remote_model,
       j.skills
FROM jobs j
JOIN (SELECT job_id, min(week_start) AS week_start, count(DISTINCT source_id) AS source_count
      FROM market_postings GROUP BY job_id) p ON p.job_id = j.id;

CREATE VIEW market_weekly AS
SELECT week_start,
       to_char(week_start, 'IW')::integer AS iso_week,
       count(*) AS new_jobs,
       count(*) FILTER (WHERE source_count > 1) AS in_several_sources,
       round(avg((remote_model = 'remote')::integer), 3) AS remote_share
FROM market_jobs
GROUP BY week_start;

CREATE VIEW market_weekly_sources AS
SELECT week_start,
       source_id,
       source_name,
       count(*) AS new_postings,
       round(avg((remote_model = 'remote')::integer), 3) AS remote_share
FROM market_postings
GROUP BY week_start, source_id, source_name;

-- Share of the week's new jobs that mention a skill.
CREATE VIEW market_weekly_skills AS
SELECT mj.week_start,
       skill,
       count(*) AS jobs,
       round(count(*)::numeric / w.new_jobs, 3) AS share
FROM market_jobs mj
CROSS JOIN LATERAL unnest(mj.skills) AS skill
JOIN market_weekly w ON w.week_start = mj.week_start
GROUP BY mj.week_start, skill, w.new_jobs;

-- Lifetimes, only for sources that report closures. Days count from the
-- source's publication date.
--   entry_days  when we started watching: postings already online before our
--               first fetch enter late (the survival estimate allows for that)
--   end_days    closed (gone_at), or the last moment we knew it was open
CREATE VIEW market_lifetimes AS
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

-- Kaplan-Meier estimate per source, in whole days, with late entry: share of
-- postings still online after `day` days. A posting counts as at risk on day
-- d when we were already watching it before d and had not lost sight of it.
CREATE VIEW market_survival AS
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

-- Per source: how many postings we watch, how many closed, the median
-- lifetime once the estimate drops to 50 %, and the share still online after
-- 14 days once some posting has been watched that long.
CREATE VIEW market_lifetime_summary AS
SELECT l.source_id,
       l.source_name,
       count(*) AS tracked,
       count(*) FILTER (WHERE l.closed) AS closed,
       (SELECT min(s.day) FROM market_survival s
        WHERE s.source_id = l.source_id AND s.still_online <= 0.5) AS median_days,
       CASE WHEN bool_or(l.end_days >= 14 AND l.entry_days < 14)
            THEN COALESCE((SELECT round(min(s.still_online)::numeric, 3) FROM market_survival s
                           WHERE s.source_id = l.source_id AND s.day <= 14), 1)
       END AS online_after_14_days
FROM market_lifetimes l
GROUP BY l.source_id, l.source_name;

-- migrate:down

DROP VIEW market_lifetime_summary;
DROP VIEW market_survival;
DROP VIEW market_lifetimes;
DROP VIEW market_weekly_skills;
DROP VIEW market_weekly_sources;
DROP VIEW market_weekly;
DROP VIEW market_jobs;
DROP VIEW market_postings;

CREATE OR REPLACE FUNCTION upsert_job(job jsonb) RETURNS TABLE(job_id bigint, is_new boolean)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_job_id bigint;
  v_is_new boolean := false;
BEGIN
  SELECT js.job_id INTO v_job_id
  FROM job_sources js
  WHERE js.source_id = job->>'source'
    AND js.source_job_id = job->>'source_job_id';

  IF v_job_id IS NULL THEN
    INSERT INTO jobs (dedupe_key, company, title, location, remote_model, employment_type,
                      salary_min, salary_max, salary_currency, salary_period,
                      url, description, tags, scope_keywords, posted_at, first_source_id)
    VALUES (job->>'dedupe_key',
            job->>'company',
            job->>'title',
            job->>'location',
            COALESCE(job->>'remote_model', 'unknown'),
            COALESCE(job->>'employment_type', 'unknown'),
            (job->>'salary_min')::integer,
            (job->>'salary_max')::integer,
            job->>'salary_currency',
            job->>'salary_period',
            job->>'url',
            COALESCE(job->>'description', ''),
            jsonb_text_array(job->'tags'),
            jsonb_text_array(job->'scope_keywords'),
            (job->>'posted_at')::timestamptz,
            job->>'source')
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id INTO v_job_id;

    IF v_job_id IS NOT NULL THEN
      v_is_new := true;
    ELSE
      SELECT j.id INTO v_job_id FROM jobs j WHERE j.dedupe_key = job->>'dedupe_key';
    END IF;
  END IF;

  IF NOT v_is_new THEN
    UPDATE jobs j SET last_seen_at = now(), gone_at = NULL WHERE j.id = v_job_id;
  END IF;

  INSERT INTO job_sources (job_id, source_id, source_job_id, url)
  VALUES (v_job_id, job->>'source', job->>'source_job_id', job->>'url')
  ON CONFLICT (source_id, source_job_id) DO UPDATE
    SET last_seen_at = now(), gone_at = NULL, url = EXCLUDED.url;

  RETURN QUERY SELECT v_job_id, v_is_new;
END
$$;

DELETE FROM app_settings WHERE key IN ('weekly_report_time', 'market_start');
ALTER TABLE jobs DROP COLUMN skills_version, DROP COLUMN skills;
ALTER TABLE job_sources DROP COLUMN tracking_ended_at, DROP COLUMN status_checked_at, DROP COLUMN posted_at;
UPDATE sources SET gone_signal = 'missing_from_list' WHERE id = 'arbeitnow';
