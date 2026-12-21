-- migrate:up

-- The daily agent search hands its list over with `npm run agent:import`
-- (plan addendum 8, package E). A sample chosen by that search, so it stays
-- out of the market statistics; it has no runs, so it is not expected.
INSERT INTO sources (id, name, kind, gone_signal, homepage_url, in_market_stats, remove_expired, expected)
VALUES ('agent', 'Agentensuche', 'api', 'none', NULL, false, false, false)
ON CONFLICT (id) DO NOTHING;

-- The agent's own rating of the posting (its column "passung"), 0 to 10.
ALTER TABLE jobs
  ADD COLUMN agent_fit numeric(3,1),
  ADD CONSTRAINT jobs_agent_fit_check CHECK (agent_fit BETWEEN 0 AND 10);

-- 'agent_page': the import read (or tried to read) the employer's page of a
-- posting, once and at no cost. Such a posting gets no paid lookup.
ALTER TABLE api_costs
  DROP CONSTRAINT api_costs_purpose_check,
  ADD CONSTRAINT api_costs_purpose_check CHECK (purpose IN ('discovery', 'posting_lookup', 'agent_page'));

-- migrate:down

DELETE FROM api_costs WHERE purpose = 'agent_page';
ALTER TABLE api_costs
  DROP CONSTRAINT api_costs_purpose_check,
  ADD CONSTRAINT api_costs_purpose_check CHECK (purpose IN ('discovery', 'posting_lookup'));
ALTER TABLE jobs DROP COLUMN agent_fit;
DELETE FROM sources s WHERE s.id = 'agent'
  AND NOT EXISTS (SELECT 1 FROM job_sources js WHERE js.source_id = s.id);
