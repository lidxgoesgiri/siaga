-- LLM request counts that survive a restart (siaga-llm's QuotaLedger, server/src/llm_quota.rs).
-- Each counted HTTP request to the provider takes one from its run and one from its UTC day.

ALTER TABLE runs ADD COLUMN llm_used integer NOT NULL DEFAULT 0 CHECK (llm_used >= 0);

CREATE TABLE llm_daily (
    day  date PRIMARY KEY,
    used integer NOT NULL CHECK (used >= 0)
);
