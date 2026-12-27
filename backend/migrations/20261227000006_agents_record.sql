-- What people made of the agents' drafts in a run, and whether the agents still write the next ones
-- (server/src/drafts.rs).
ALTER TABLE runs
    ADD COLUMN agents_on_duty boolean NOT NULL DEFAULT true,
    ADD COLUMN agents_decided integer NOT NULL DEFAULT 0,
    ADD COLUMN agents_corrected integer NOT NULL DEFAULT 0;
