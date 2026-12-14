-- migrate:up

-- The watchlist reads more than Personio (plan addendum of 2026-12-07):
-- the public job board interfaces of Greenhouse, Ashby and Recruitee, and
-- plain career pages ('careers': list of job links, details via schema.org
-- JobPosting or page text). All of them are one source, "Firmenseiten";
-- companies.ats says how a company's feed_url is read.
ALTER TABLE companies DROP CONSTRAINT companies_ats_check;
ALTER TABLE companies ADD CONSTRAINT companies_ats_check
  CHECK (ats IN ('personio', 'greenhouse', 'ashby', 'recruitee', 'careers'));

INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats, remove_expired, expected)
VALUES ('watchlist', 'Firmenseiten', 'api', 'missing_from_list', NULL, false, false, true)
ON CONFLICT (id) DO NOTHING;

-- Runs of 10 Fetch Career Pages have their own row, so the digest shows the
-- career pages apart from the interface feeds; their postings belong to 'watchlist'.
INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats, remove_expired, expected)
VALUES ('careers', 'Karriereseiten', 'api', 'none', NULL, false, false, true)
ON CONFLICT (id) DO NOTHING;

-- Postings of the old source 'personio' move over; their id gets the ATS in front:
-- 'musterwerk-gmbh:1234567' becomes 'personio:musterwerk-gmbh:1234567'.
UPDATE job_sources SET source_id = 'watchlist', source_job_id = 'personio:' || source_job_id WHERE source_id = 'personio';
UPDATE jobs SET first_source_id = 'watchlist' WHERE first_source_id = 'personio';
UPDATE runs SET source_id = 'watchlist' WHERE source_id = 'personio';
DELETE FROM sources WHERE id = 'personio';

DROP FUNCTION save_feed_results(jsonb);
DROP FUNCTION record_feed_listing(text, text[]);

-- After a complete, successful fetch of one company feed. $1: the id prefix of
-- that feed ('personio:acme:', 'careers:17:'), $2: the full ids it listed.
-- Listed postings start counting from zero again; postings that are not listed
-- count one more miss and are marked gone at two misses in a row.
CREATE FUNCTION record_feed_listing(p_prefix text, p_ids text[]) RETURNS TABLE (missed integer, gone integer)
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

-- Saves the outcome of one run. $1: [{ company_id, prefix, ok, error, ids: [...] }]
-- Only complete, successful fetches count misses.
CREATE FUNCTION save_feed_results(p_results jsonb) RETURNS TABLE (prefix text, ok boolean, missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  r record;
  l record;
BEGIN
  FOR r IN SELECT * FROM jsonb_to_recordset(p_results) AS x (company_id bigint, prefix text, ok boolean, error text, ids jsonb) LOOP
    UPDATE companies c
    SET last_attempt_at = now(),
        last_success_at = CASE WHEN r.ok THEN now() ELSE c.last_success_at END,
        first_fetch_at = CASE WHEN r.ok THEN COALESCE(c.first_fetch_at, now()) ELSE c.first_fetch_at END,
        last_error = CASE WHEN r.ok THEN NULL ELSE left(r.error, 500) END
    WHERE c.id = r.company_id;
    IF r.ok THEN
      SELECT * INTO l FROM record_feed_listing(r.prefix, ARRAY(SELECT jsonb_array_elements_text(r.ids)));
      RETURN QUERY SELECT r.prefix, true, l.missed, l.gone;
    ELSE
      RETURN QUERY SELECT r.prefix, false, 0, 0;
    END IF;
  END LOOP;
END
$$;

-- migrate:down

DROP FUNCTION save_feed_results(jsonb);
DROP FUNCTION record_feed_listing(text, text[]);

INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats, remove_expired, expected)
VALUES ('personio', 'Personio (Firmenfeeds)', 'api', 'missing_from_list', 'https://www.personio.de', false, false, true);
DELETE FROM jobs WHERE first_source_id = 'watchlist' AND NOT EXISTS (
  SELECT 1 FROM job_sources js WHERE js.job_id = jobs.id AND js.source_job_id LIKE 'personio:%');
DELETE FROM job_sources WHERE source_id = 'watchlist' AND source_job_id NOT LIKE 'personio:%';
UPDATE job_sources SET source_id = 'personio', source_job_id = substr(source_job_id, 10) WHERE source_id = 'watchlist';
UPDATE jobs SET first_source_id = 'personio' WHERE first_source_id = 'watchlist';
UPDATE runs SET source_id = 'personio' WHERE source_id = 'watchlist';
DELETE FROM runs WHERE source_id = 'careers';
DELETE FROM sources WHERE id IN ('watchlist', 'careers');
DELETE FROM companies WHERE ats IN ('greenhouse', 'ashby', 'recruitee', 'careers');
ALTER TABLE companies DROP CONSTRAINT companies_ats_check;
ALTER TABLE companies ADD CONSTRAINT companies_ats_check CHECK (ats IN ('personio'));

CREATE FUNCTION record_feed_listing(p_slug text, p_ids text[]) RETURNS TABLE (missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_missed integer;
  v_gone integer;
BEGIN
  UPDATE job_sources js
  SET missing_count = js.missing_count + 1,
      gone_at = CASE WHEN js.missing_count + 1 >= 2 THEN COALESCE(js.gone_at, now()) ELSE js.gone_at END
  WHERE js.source_id = 'personio'
    AND js.source_job_id LIKE p_slug || ':%'
    AND js.gone_at IS NULL
    AND NOT (split_part(js.source_job_id, ':', 2) = ANY (p_ids));
  GET DIAGNOSTICS v_missed = ROW_COUNT;
  UPDATE jobs j SET gone_at = now()
  WHERE j.gone_at IS NULL
    AND EXISTS (SELECT 1 FROM job_sources js WHERE js.job_id = j.id AND js.source_id = 'personio' AND js.source_job_id LIKE p_slug || ':%')
    AND NOT EXISTS (SELECT 1 FROM job_sources o WHERE o.job_id = j.id AND o.gone_at IS NULL);
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  RETURN QUERY SELECT v_missed, v_gone;
END
$$;

CREATE FUNCTION save_feed_results(p_results jsonb) RETURNS TABLE (slug text, ok boolean, missed integer, gone integer)
    LANGUAGE plpgsql
    AS $$
DECLARE
  r record;
  l record;
BEGIN
  FOR r IN SELECT * FROM jsonb_to_recordset(p_results) AS x (company_id bigint, slug text, ok boolean, error text, ids jsonb) LOOP
    UPDATE companies c
    SET last_attempt_at = now(),
        last_success_at = CASE WHEN r.ok THEN now() ELSE c.last_success_at END,
        first_fetch_at = CASE WHEN r.ok THEN COALESCE(c.first_fetch_at, now()) ELSE c.first_fetch_at END,
        last_error = CASE WHEN r.ok THEN NULL ELSE left(r.error, 500) END
    WHERE c.id = r.company_id;
    IF r.ok THEN
      SELECT * INTO l FROM record_feed_listing(r.slug, ARRAY(SELECT jsonb_array_elements_text(r.ids)));
      RETURN QUERY SELECT r.slug, true, l.missed, l.gone;
    ELSE
      RETURN QUERY SELECT r.slug, false, 0, 0;
    END IF;
  END LOOP;
END
$$;
