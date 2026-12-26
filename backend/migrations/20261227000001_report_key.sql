-- The key of a run's report link. Whoever holds it can add a report to the run and nothing else: the
-- id of the run opens the whole console, so it stays with the desk.
ALTER TABLE runs ADD COLUMN report_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
