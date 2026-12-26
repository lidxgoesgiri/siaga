-- Assignments the incident agent drafts for a person to approve (server/src/drafts.rs). body is the
-- draft as the API and the stream send it (contracts/schemas/sse/draft-updated.schema.json).
CREATE TABLE drafts (
    id           uuid PRIMARY KEY,
    run_id       uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    incident_id  uuid NOT NULL REFERENCES incidents (id) ON DELETE CASCADE,
    body         jsonb NOT NULL,
    status       text NOT NULL GENERATED ALWAYS AS (body ->> 'status') STORED
                 CHECK (status IN ('working', 'ready', 'approved', 'dismissed', 'nothing')),
    -- Event time of the newest report the agent read; null until it has read them.
    until_t      double precision
);

CREATE INDEX drafts_run_idx ON drafts (run_id);
CREATE INDEX drafts_incident_idx ON drafts (incident_id);
-- An incident has at most one draft in the works or waiting for a person.
CREATE UNIQUE INDEX drafts_open_idx ON drafts (incident_id) WHERE status IN ('working', 'ready');

ALTER TABLE jobs DROP CONSTRAINT jobs_kind_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_kind_check CHECK (kind IN ('gate', 'extract', 'cluster', 'draft'));
