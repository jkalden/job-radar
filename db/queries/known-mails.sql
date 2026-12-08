-- Postgres node "Known mails" in 12 Fetch Alert Mails ("Always Output Data"
-- on, so a run where every mail is new still goes on).
-- $1: the ids "List messages" returned, as a JSON array
SELECT message_id FROM mail_messages WHERE message_id IN (SELECT jsonb_array_elements_text($1::jsonb));
