-- The pages on which the three teams of a run see what the desk assigns them, and say what became of it
-- (server/src/teams.rs). A key opens the page of its team and nothing else.
ALTER TABLE runs
    ADD COLUMN sar_key       uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    ADD COLUMN medical_key   uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    ADD COLUMN logistics_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

-- A team takes what it was assigned, and finishes it.
ALTER TABLE actions DROP CONSTRAINT actions_action_check;
ALTER TABLE actions ADD CONSTRAINT actions_action_check
    CHECK (action IN ('acknowledge', 'assign', 'wrong_class', 'take', 'finish'));
