-- Siaga schema: every table of the PRD data model plus the per-run event log behind the SSE stream.
--
-- Conventions: ids minted by the server are UUIDv7; every run-scoped row is deleted with its run
-- (ON DELETE CASCADE), because demo runs are deleted 24 hours after creation. Status columns are
-- text with CHECK constraints rather than Postgres enums, so adding a value is a one-line migration.

-- Reference data: the HumAID events that can be replayed. Upserted at startup from data/events.json
-- and the replay corpora, because migrations cannot read files.
CREATE TABLE events (
    id          text PRIMARY KEY,
    name        text NOT NULL,
    year        smallint NOT NULL,
    kind        text NOT NULL,
    bbox        jsonb NOT NULL,
    start_at    timestamptz NOT NULL,
    n_messages  integer NOT NULL CHECK (n_messages >= 0),
    n_p0        integer NOT NULL CHECK (n_p0 >= 0),
    duration_s  double precision NOT NULL CHECK (duration_s >= 0),
    model_id    text NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Certified thresholds, copied from the calibration files in the repository.
CREATE TABLE calibrations (
    model_id    text NOT NULL,
    version     text NOT NULL,
    score       text NOT NULL CHECK (score IN ('s0', 's1')),
    alpha       double precision NOT NULL,
    delta       double precision NOT NULL,
    n           integer NOT NULL,
    k           integer,
    tau         double precision,
    ucb         double precision,
    certifiable boolean NOT NULL,
    data_hash   text NOT NULL,
    loaded_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (model_id, version, score, alpha)
);

-- One replay run: the unit of isolation between visitors.
CREATE TABLE runs (
    id                  uuid PRIMARY KEY,
    event_id            text NOT NULL REFERENCES events (id),
    status              text NOT NULL CHECK (status IN ('playing', 'paused', 'stopped')),
    speed               double precision NOT NULL CHECK (speed >= 1 AND speed <= 600),
    alpha               double precision NOT NULL CHECK (alpha IN (0.02, 0.05, 0.1)),
    llm_mode            text NOT NULL DEFAULT 'on' CHECK (llm_mode IN ('on', 'simulated_down')),
    audit_rate          double precision NOT NULL CHECK (audit_rate >= 0 AND audit_rate <= 1),
    -- Stored as bigint; the server only draws seeds below 2^63.
    audit_seed          bigint NOT NULL CHECK (audit_seed >= 0),
    ip_hash             text NOT NULL,
    model_id            text NOT NULL,
    model_version       text NOT NULL,
    calibration_version text NOT NULL,
    -- Replay position: next corpus index to send and the event time reached so far.
    replay_pos          integer NOT NULL DEFAULT 0 CHECK (replay_pos >= 0),
    event_t             double precision NOT NULL DEFAULT 0 CHECK (event_t >= 0),
    duration_s          double precision NOT NULL CHECK (duration_s >= 0),
    -- Wall time of the last replay tick; null while not playing.
    ticked_at           timestamptz,
    paused_at           timestamptz,
    -- Last SSE sequence id handed out for this run.
    last_seq            bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    created_at          timestamptz NOT NULL DEFAULT now(),
    expires_at          timestamptz NOT NULL,
    stopped_at          timestamptz
);

CREATE INDEX runs_active_idx ON runs (status) WHERE status <> 'stopped';
CREATE INDEX runs_expires_idx ON runs (expires_at);

-- Incoming messages, replayed or live. text is kept for embedding; text_masked (phone numbers
-- replaced) is what the API, the stream and the search ever show.
CREATE TABLE messages (
    id            uuid PRIMARY KEY,
    run_id        uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    source        text NOT NULL,
    external_id   text,
    text          text NOT NULL CHECK (octet_length(text) <= 4096),
    text_masked   text NOT NULL,
    content_hash  bytea NOT NULL,
    sent_at       timestamptz NOT NULL,
    received_at   timestamptz NOT NULL DEFAULT now(),
    t             double precision NOT NULL CHECK (t >= 0),
    origin        text NOT NULL CHECK (origin IN ('live', 'replay', 'cache', 'fallback')),
    -- Dataset label of a replayed message; null for live messages.
    label         text,
    is_p0         boolean,
    UNIQUE (run_id, content_hash)
);

CREATE UNIQUE INDEX messages_external_idx ON messages (run_id, source, external_id)
    WHERE external_id IS NOT NULL;

-- Work items. Claimed with FOR UPDATE SKIP LOCKED; a running job whose lease has passed is taken
-- again by any worker. A finished job is deleted: its result lives in decisions or extractions.
CREATE TABLE jobs (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind         text NOT NULL CHECK (kind IN ('gate', 'extract', 'cluster')),
    run_id       uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    message_id   uuid NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    -- extract: 'queue' or 'promotion'.
    purpose      text,
    status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'failed')),
    attempts     integer NOT NULL DEFAULT 0,
    run_after    timestamptz NOT NULL DEFAULT now(),
    lease_until  timestamptz,
    locked_by    text,
    last_error   text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (kind, message_id)
);

CREATE INDEX jobs_ready_idx ON jobs (kind, run_after, id) WHERE status = 'queued';
CREATE INDEX jobs_lease_idx ON jobs (kind, lease_until) WHERE status = 'running';
CREATE INDEX jobs_run_idx ON jobs (run_id);

-- Decision receipts. Written once per message and never changed (a trigger refuses updates).
CREATE TABLE decisions (
    message_id          uuid PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
    run_id              uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    s0                  double precision NOT NULL,
    s1                  double precision NOT NULL,
    probs               jsonb NOT NULL,
    class               text NOT NULL,
    g                   double precision NOT NULL,
    passed              boolean NOT NULL,
    alpha               double precision NOT NULL,
    tau0                double precision,
    tau1                double precision,
    model_id            text NOT NULL,
    model_version       text NOT NULL,
    calibration_version text NOT NULL,
    audit               boolean NOT NULL,
    audit_rate          double precision NOT NULL,
    audit_seed          bigint NOT NULL,
    latency_ms          double precision NOT NULL,
    decided_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX decisions_run_idx ON decisions (run_id);

-- LLM extraction results; promoted marks a message the LLM moved into the queue.
CREATE TABLE extractions (
    message_id        uuid PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
    run_id            uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    status            text NOT NULL CHECK (status IN ('ok', 'failed', 'quota', 'breaker')),
    needs             jsonb NOT NULL DEFAULT '[]',
    location          text,
    people            integer,
    urgency           text CHECK (urgency IN ('high', 'medium', 'low')),
    contact           boolean,
    summary           text,
    origin            text NOT NULL,
    model             text,
    promoted          boolean NOT NULL DEFAULT false,
    prompt_tokens     integer,
    completion_tokens integer,
    cost_usd          double precision,
    latency_ms        double precision,
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX extractions_run_idx ON extractions (run_id);

-- Offline geocoding results.
CREATE TABLE places (
    message_id  uuid PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
    run_id      uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    name        text NOT NULL,
    lat         double precision NOT NULL,
    lon         double precision NOT NULL,
    geonameid   bigint NOT NULL,
    confidence  double precision NOT NULL
);

CREATE TABLE incidents (
    id           uuid PRIMARY KEY,
    run_id       uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    lat          double precision NOT NULL,
    lon          double precision NOT NULL,
    place        text,
    count        integer NOT NULL CHECK (count >= 1),
    priority     text NOT NULL CHECK (priority IN ('urgent', 'normal')),
    open_urgent  integer NOT NULL CHECK (open_urgent >= 0),
    first_at     timestamptz NOT NULL,
    last_at      timestamptz NOT NULL,
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX incidents_run_idx ON incidents (run_id);

CREATE TABLE incident_messages (
    incident_id  uuid NOT NULL REFERENCES incidents (id) ON DELETE CASCADE,
    message_id   uuid NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    run_id       uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    PRIMARY KEY (incident_id, message_id)
);

CREATE UNIQUE INDEX incident_messages_message_idx ON incident_messages (message_id);

-- Dispatcher actions. One row per Idempotency-Key within a run; request_hash tells a replay of the
-- same request from a different request under a reused key.
CREATE TABLE actions (
    id               uuid PRIMARY KEY,
    run_id           uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    message_id       uuid NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    idempotency_key  text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
    request_hash     bytea NOT NULL,
    action           text NOT NULL CHECK (action IN ('acknowledge', 'assign', 'wrong_class')),
    role             text CHECK (role IN ('sar', 'medical', 'logistics')),
    class            text,
    at               timestamptz NOT NULL DEFAULT now(),
    UNIQUE (run_id, idempotency_key)
);

CREATE INDEX actions_message_idx ON actions (message_id, at);

-- Labels that feed the running miss-rate bound: the dataset label of an audited replay message,
-- or a dispatcher's "wrong class".
CREATE TABLE audit_labels (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id      uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    message_id  uuid NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    source      text NOT NULL CHECK (source IN ('dataset', 'dispatcher', 'eval')),
    class       text NOT NULL,
    is_p0       boolean NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX audit_labels_dataset_idx ON audit_labels (message_id) WHERE source = 'dataset';
CREATE INDEX audit_labels_run_idx ON audit_labels (run_id);

-- Append-only log of operator-visible changes (alpha, LLM mode, run controls, actions). Kept after
-- its run is deleted; holds no message text.
CREATE TABLE audit_log (
    id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id   uuid,
    actor    text NOT NULL,
    kind     text NOT NULL,
    payload  jsonb NOT NULL,
    at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_run_idx ON audit_log (run_id, at);

-- The per-run event log behind GET /v1/runs/{id}/stream: seq is the SSE id, replayed on
-- reconnect with Last-Event-ID.
CREATE TABLE run_events (
    run_id   uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    seq      bigint NOT NULL CHECK (seq >= 1),
    kind     text NOT NULL,
    payload  jsonb NOT NULL,
    at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id, seq)
);

-- Decisions and the audit log are receipts: refuse to rewrite them.
CREATE FUNCTION siaga_refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER decisions_immutable BEFORE UPDATE ON decisions
    FOR EACH ROW EXECUTE FUNCTION siaga_refuse_change();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION siaga_refuse_change();
