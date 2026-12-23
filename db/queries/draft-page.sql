-- Postgres node "Draft" in 14 Jobs Page ("Always Output Data" on): one posting
-- with its cover letter draft, whichever variant of the posting the id names.
-- $1: job id from the page's address (0 when it is no number)
SELECT j.id AS job_id,
       j.title,
       j.company,
       j.url,
       e.fit,
       e.reason,
       e.proof,
       e.gap,
       (SELECT v.application_status FROM jobs v
        WHERE COALESCE(v.posting_key, v.id::text) = COALESCE(j.posting_key, j.id::text)
          AND v.application_status IS NOT NULL
        ORDER BY v.application_status_at DESC LIMIT 1) AS application_status,
       d.status AS draft_status,
       d.draft,
       (SELECT value FROM app_settings WHERE key = 'status_token') AS status_token
FROM jobs j
LEFT JOIN evaluations e ON e.job_id = j.id
LEFT JOIN application_drafts d ON d.posting_key = j.posting_key
WHERE j.id = $1::bigint;
