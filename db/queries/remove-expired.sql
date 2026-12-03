-- Postgres node "Remove expired" in 04 Process New Jobs (daily, also while a
-- source workflow is switched off).
-- Deletes expired postings of sources whose terms require it (sources.remove_expired).
SELECT postings_removed, jobs_removed FROM remove_expired_postings();
