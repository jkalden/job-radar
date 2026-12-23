-- Postgres node "Postings to recheck" in 15 Recheck Postings.
-- Treffer and Prüffälle the digest may still report, whose posting lives on an
-- employer's site or ATS (watchlist, career page, or found by the lookup):
-- their own page is fetched once more before the digest. LinkedIn, StepStone
-- and the Bundesagentur are never fetched (terms of use); Arbeitnow and Jobicy
-- have their own closing signals; jobs.lever.co keeps AI crawlers out, Lever's API tells
-- when a posting is gone. One row per posting, the page of the
-- employer's source.
SELECT DISTINCT ON (j.id)
       j.id AS job_id,
       js.url
FROM jobs j
JOIN evaluations e ON e.job_id = j.id
JOIN job_sources js ON js.job_id = j.id AND js.source_id IN ('watchlist', 'careers', 'lookup')
WHERE e.outcome = 'model_scored'
  AND e.result IN ('treffer', 'prueffall')
  AND e.closed_at IS NULL
  AND j.gone_at IS NULL
  AND js.gone_at IS NULL
  -- The job list shows 30 days, the digest 14: both should show no closed posting.
  AND j.first_seen_at > now() - interval '30 days'
  AND js.url ~ '^https?://'
  AND js.url !~* '^https?://jobs\.(eu\.)?lever\.co/'
ORDER BY j.id, js.last_seen_at DESC;
