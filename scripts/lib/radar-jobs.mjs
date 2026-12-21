// The radar's jobs as the measurements need them (recall, measure), read from
// the running radar. Needs Docker; never part of npm test.
import { radarQuery } from './stack.mjs';

/**
 * Every job with its links and sources; `seed_only`: the radar knows it only
 * through watchlist companies that came from the goldset.
 */
export function radarJobs() {
  return radarQuery(`
  SELECT j.id AS job_id, j.title, j.company, j.gone_at IS NOT NULL AS gone,
         array_agg(DISTINCT js.url) || array_agg(DISTINCT j.url) AS urls,
         array_agg(DISTINCT js.source_id) AS sources,
         e.outcome, e.rule_reasons, e.fit, e.exclusions, e.result, e.closed_at IS NOT NULL AS closed,
         -- The agent import and the lookup are no finds of the radar, so they do not count as a second way to the job.
         bool_and(js.source_id = 'watchlist' AND COALESCE(c.origin, 'seed') = 'seed')
           FILTER (WHERE js.source_id NOT IN ('agent', 'lookup')) AS seed_only
  FROM jobs j
  JOIN job_sources js ON js.job_id = j.id
  LEFT JOIN companies c ON js.source_id = 'watchlist' AND (
         (split_part(js.source_job_id, ':', 1) = 'careers' AND c.id::text = split_part(js.source_job_id, ':', 2))
      OR (split_part(js.source_job_id, ':', 1) <> 'careers' AND c.ats = split_part(js.source_job_id, ':', 1) AND c.ats_slug = split_part(js.source_job_id, ':', 2)))
  LEFT JOIN evaluations e ON e.job_id = j.id
  GROUP BY j.id, e.outcome, e.rule_reasons, e.fit, e.exclusions, e.result, e.closed_at`);
}

/**
 * Would the digest show it? A Treffer or Prüffall that is still open. Evaluations
 * from before the result classes (08.12.) count by fit and exclusions.
 */
export function recommendedBy(threshold) {
  return (job) => {
    if (!job || job.gone || job.closed || job.outcome !== 'model_scored') return false;
    if (job.result) return job.result === 'treffer' || job.result === 'prueffall';
    return Number(job.fit) >= threshold && (job.exclusions ?? []).length === 0;
  };
}
