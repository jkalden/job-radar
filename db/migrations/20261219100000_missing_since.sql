-- migrate:up

-- Company feeds are fetched every two hours instead of once a day (plan
-- addendum 8). "Closed after two complete fetches in a row without the posting"
-- meant two days until now; missing_since keeps that meaning: the second miss
-- closes a posting only when the first one is about a day old.
ALTER TABLE job_sources ADD COLUMN missing_since timestamptz;
UPDATE job_sources SET missing_since = now() WHERE missing_count > 0 AND gone_at IS NULL;

-- As in 20261208100000_watchlist_feeds.sql, plus missing_since. 23 hours: the
-- same round of the next day counts, also when it starts some minutes earlier.
CREATE OR REPLACE FUNCTION record_feed_listing(p_prefix text, p_ids text[]) RETURNS TABLE (missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_missed integer;
  v_gone integer;
BEGIN
  UPDATE job_sources js
  SET missing_count = 0, last_seen_at = now()
  WHERE js.source_id = 'watchlist' AND js.source_job_id = ANY (p_ids) AND js.gone_at IS NULL;

  -- upsert_job resets only missing_count, so a count of 0 starts a new missing_since.
  UPDATE job_sources js
  SET missing_count = js.missing_count + 1,
      missing_since = CASE WHEN js.missing_count = 0 THEN now() ELSE js.missing_since END,
      gone_at = CASE WHEN js.missing_count >= 1 AND js.missing_since <= now() - interval '23 hours' THEN now() END
  WHERE js.source_id = 'watchlist'
    AND starts_with(js.source_job_id, p_prefix)
    AND js.gone_at IS NULL
    AND NOT (js.source_job_id = ANY (p_ids));
  GET DIAGNOSTICS v_missed = ROW_COUNT;

  UPDATE jobs j SET gone_at = now()
  WHERE j.gone_at IS NULL
    AND EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.source_id = 'watchlist' AND starts_with(js.source_job_id, p_prefix))
    AND NOT EXISTS (SELECT 1 FROM job_sources o WHERE o.job_id = j.id AND o.gone_at IS NULL);
  GET DIAGNOSTICS v_gone = ROW_COUNT;

  RETURN QUERY SELECT v_missed, v_gone;
END
$$;

-- migrate:down

CREATE OR REPLACE FUNCTION record_feed_listing(p_prefix text, p_ids text[]) RETURNS TABLE (missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_missed integer;
  v_gone integer;
BEGIN
  UPDATE job_sources js
  SET missing_count = 0, last_seen_at = now()
  WHERE js.source_id = 'watchlist' AND js.source_job_id = ANY (p_ids) AND js.gone_at IS NULL;

  UPDATE job_sources js
  SET missing_count = js.missing_count + 1,
      gone_at = CASE WHEN js.missing_count + 1 >= 2 THEN COALESCE(js.gone_at, now()) ELSE js.gone_at END
  WHERE js.source_id = 'watchlist'
    AND starts_with(js.source_job_id, p_prefix)
    AND js.gone_at IS NULL
    AND NOT (js.source_job_id = ANY (p_ids));
  GET DIAGNOSTICS v_missed = ROW_COUNT;

  UPDATE jobs j SET gone_at = now()
  WHERE j.gone_at IS NULL
    AND EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.source_id = 'watchlist' AND starts_with(js.source_job_id, p_prefix))
    AND NOT EXISTS (SELECT 1 FROM job_sources o WHERE o.job_id = j.id AND o.gone_at IS NULL);
  GET DIAGNOSTICS v_gone = ROW_COUNT;

  RETURN QUERY SELECT v_missed, v_gone;
END
$$;

ALTER TABLE job_sources DROP COLUMN missing_since;
