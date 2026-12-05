-- LLM answers that survive a restart (siaga-llm's AnswerStore, server/src/llm_answers.rs).
-- One row per distinct masked message text, keyed by the hex SHA-256 of that text; the text itself
-- is not stored. A replay the provider has answered before costs no requests. Rows older than 30
-- days are deleted by the housekeeping task.

CREATE TABLE llm_answers (
    text_hash  text PRIMARY KEY CHECK (length(text_hash) = 64),
    answer     jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
