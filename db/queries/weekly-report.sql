-- Postgres node "Report data" in 06 Weekly Report: everything the message
-- shows, as one row. Every market number comes from a market_* view
-- (db/migrations/20261203100000_market_tracking.sql), the reporting speed from
-- posting_speed (20261221100000_posting_speed.sql, also used by npm run measure).
-- $1: week start ('YYYY-MM-DD', a Monday, from weekly-report-due.sql)
WITH week AS (
  SELECT $1::date AS start
), settings AS (
  SELECT value::date AS market_start FROM app_settings WHERE key = 'market_start'
)
SELECT
  to_char(w.start, 'IW')::integer AS iso_week,
  to_char(w.start, 'DD.MM.') || '–' || to_char(w.start + 6, 'DD.MM.YYYY') AS period_label,
  (SELECT row_to_json(x) FROM market_weekly x WHERE x.week_start = w.start) AS this_week,
  (SELECT row_to_json(x) FROM market_weekly x
   WHERE x.week_start = w.start - 7 AND x.week_start >= s.market_start) AS previous_week,
  (SELECT COALESCE(json_agg(x ORDER BY x.week_start), '[]')
   FROM (SELECT week_start, iso_week, new_jobs FROM market_weekly
         WHERE week_start BETWEEN greatest(s.market_start, w.start - 49) AND w.start) x) AS trend,
  (SELECT COALESCE(json_agg(x ORDER BY x.new_postings DESC, x.source_name), '[]')
   FROM market_weekly_sources x WHERE x.week_start = w.start) AS sources,
  (SELECT COALESCE(json_agg(x ORDER BY x.jobs DESC, x.skill), '[]')
   FROM (SELECT skill, jobs, share FROM market_weekly_skills
         WHERE week_start = w.start ORDER BY jobs DESC, skill LIMIT 10) x) AS skills,
  (SELECT COALESCE(json_agg(x ORDER BY x.source_name), '[]') FROM market_lifetime_summary x) AS lifetimes,
  (SELECT COALESCE(json_agg(src.name ORDER BY src.name), '[]')
   FROM sources src
   WHERE src.gone_signal = 'none'
     AND EXISTS (SELECT 1 FROM market_postings p WHERE p.source_id = src.id AND p.week_start = w.start)) AS unmeasured_sources,
  -- What the market scope dropped in this week (2026-12-15): count by reason and 20 titles at random.
  -- Pages that are no posting at all (NOT_A_POSTING in src/lib/careers.js, 2026-12-21) are not counted.
  (SELECT json_build_object(
            'count', (SELECT count(*) FROM scope_rejects r WHERE r.first_seen_at >= w.start AND r.first_seen_at < w.start + 7 AND r.reason <> 'keine Stelle erkannt'),
            'reasons', (SELECT COALESCE(json_agg(x ORDER BY x.n DESC), '[]') FROM (
                          SELECT reason, count(*) AS n FROM scope_rejects r
                          WHERE r.first_seen_at >= w.start AND r.first_seen_at < w.start + 7 AND r.reason <> 'keine Stelle erkannt' GROUP BY reason) x),
            'sample', (SELECT COALESCE(json_agg(x.title), '[]') FROM (
                          SELECT title FROM scope_rejects r
                          WHERE r.first_seen_at >= w.start AND r.first_seen_at < w.start + 7 AND r.reason <> 'keine Stelle erkannt'
                          ORDER BY md5(r.source_id || r.source_job_id) LIMIT 20) x))) AS scope_rejects,
  -- Reporting speed after the first signal (addendum 8, package C).
  (SELECT COALESCE(json_agg(x), '[]') FROM posting_speed(w.start) x) AS speed,
  -- Cover letter drafts of the week and what their model calls cost (package H).
  (SELECT json_build_object('written', COALESCE(sum(found), 0), 'calls', count(*), 'usd', COALESCE(sum(cost_usd), 0))
   FROM api_costs WHERE purpose = 'application_draft'
     AND (created_at AT TIME ZONE 'Europe/Berlin')::date BETWEEN w.start AND w.start + 6) AS drafts,
  -- The last `npm run measure` (recall against goldset and agent list, precision), when there is one.
  (SELECT value::jsonb || jsonb_build_object('updated', to_char(updated_at AT TIME ZONE 'Europe/Berlin', 'DD.MM.'))
   FROM app_settings WHERE key = 'last_measurement') AS measurement
FROM week w, settings s;
