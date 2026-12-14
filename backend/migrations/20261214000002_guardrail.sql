-- The shift-response guardrail (server/src/guardrail.rs): when an active guarantee's running miss
-- rate has an anytime-valid lower bound above alpha, the server moves the run to the next certified
-- alpha below and writes the evidence to the audit log. It only ever tightens. On for a new run;
-- PUT /v1/runs/{id}/guardrail turns it off.

ALTER TABLE runs ADD COLUMN auto_guardrail boolean NOT NULL DEFAULT true;

-- Dispatcher corrections are read per run and message by the guarantee monitor.
CREATE INDEX audit_labels_dispatcher_idx ON audit_labels (run_id, message_id, id)
    WHERE source = 'dispatcher';
