-- Postgres node "Save mails" in 12 Fetch Alert Mails: remembers every mail
-- read in this run. Always returns one row, so "Finish run" runs on a day
-- without new mail too.
-- $1: the `mails` field of "Mail results", as JSON
WITH saved AS (
  INSERT INTO mail_messages (message_id, provider, kind, received_at, postings, postings_in_scope, problems, run_id)
  SELECT m.message_id, m.provider, m.kind, m.received_at, m.postings, m.postings_in_scope,
         ARRAY(SELECT jsonb_array_elements_text(m.problems)), m.run_id
  FROM jsonb_to_recordset($1::jsonb) AS m (message_id text, provider text, kind text, received_at timestamptz,
                                           postings integer, postings_in_scope integer, problems jsonb, run_id bigint)
  ON CONFLICT (message_id) DO NOTHING
  RETURNING 1
)
SELECT count(*)::integer AS saved FROM saved;
