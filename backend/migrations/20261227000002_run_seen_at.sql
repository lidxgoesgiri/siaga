-- When somebody last had the run's stream open; null until somebody does. Every server process keeps
-- it current for the runs of its own viewers, so a run is stopped only once nobody watches it anywhere.
-- A page that closes sets it back (POST /v1/runs/{run_id}/leave).

ALTER TABLE runs ADD COLUMN seen_at timestamptz;
