-- Who sent a report by SMS, as a hash under the server's key: it joins an answer to its question
-- (server/src/reports.rs). The number itself is not kept, and the hash goes with the run.
ALTER TABLE messages ADD COLUMN sender bytea;
CREATE INDEX messages_sender_idx ON messages (run_id, sender) WHERE sender IS NOT NULL;
