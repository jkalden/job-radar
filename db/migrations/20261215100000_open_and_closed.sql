-- migrate:up

-- Comparison with the agent search (2026-12-15):
-- * "anzeige_oeffnen": an alert posting known only by its title, with a
--   promising title. It is never dropped for lack of detail; the digest lists
--   it in its own section so the candidate opens it.
-- * closed_at / closed_reason: a fresh request to the posting's own page
--   (employer site or ATS, never LinkedIn) found it closed before the digest
--   reported it: 404, a redirect away from the posting, or "archiviert".
ALTER TABLE evaluations DROP CONSTRAINT evaluations_result_check;
ALTER TABLE evaluations
  ADD CONSTRAINT evaluations_result_check
    CHECK (result IN ('treffer', 'prueffall', 'ausschluss', 'kein_treffer', 'anzeige_oeffnen')),
  ADD COLUMN closed_at     timestamptz,
  ADD COLUMN closed_reason text;

-- migrate:down

ALTER TABLE evaluations DROP COLUMN closed_reason, DROP COLUMN closed_at;
UPDATE evaluations SET result = 'kein_treffer' WHERE result = 'anzeige_oeffnen';
ALTER TABLE evaluations DROP CONSTRAINT evaluations_result_check;
ALTER TABLE evaluations
  ADD CONSTRAINT evaluations_result_check
    CHECK (result IN ('treffer', 'prueffall', 'ausschluss', 'kein_treffer'));
