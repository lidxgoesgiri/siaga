-- Every audit entry is sealed when it is written. `entry` is its exact text and holds the hash of the
-- run's entry before it; `hash` is the SHA-256 of that text. So a copy of the log can be checked without
-- this database: an entry that was changed, moved or taken out of the middle breaks the chain. Entries
-- from before this migration stay as they are, unsealed.
ALTER TABLE audit_log
    ADD COLUMN seq   bigint,
    ADD COLUMN entry text,
    ADD COLUMN hash  text;

CREATE UNIQUE INDEX audit_log_seq_idx ON audit_log (run_id, seq) WHERE seq IS NOT NULL;

CREATE FUNCTION siaga_seal_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    last record;
BEGIN
    -- One writer at a time for each run, by the same lock that appending an event takes.
    PERFORM 1 FROM runs WHERE id = NEW.run_id FOR NO KEY UPDATE;
    SELECT seq, hash INTO last FROM audit_log
     WHERE run_id = NEW.run_id AND seq IS NOT NULL ORDER BY seq DESC LIMIT 1;
    NEW.seq := coalesce(last.seq, 0) + 1;
    NEW.at := clock_timestamp();
    NEW.entry := json_build_object(
        'seq', NEW.seq,
        'at', to_char(NEW.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'actor', NEW.actor,
        'kind', NEW.kind,
        'payload', NEW.payload,
        'run_id', NEW.run_id,
        'prev', last.hash)::text;
    NEW.hash := encode(sha256(convert_to(NEW.entry, 'UTF8')), 'hex');
    RETURN NEW;
END;
$$;

CREATE TRIGGER audit_log_seal BEFORE INSERT ON audit_log
    FOR EACH ROW WHEN (NEW.run_id IS NOT NULL) EXECUTE FUNCTION siaga_seal_audit();
