# Load tests

[oha](https://github.com/hatoo/oha) against `POST /v1/messages`, the three scenarios of the
evaluation plan:

| Scenario | Load | LLM |
| --- | --- | --- |
| `steady` | 50 messages/s for 5 minutes | on |
| `spike_10x` | 500 messages/s for 60 seconds | on |
| `spike_10x_llm_off` | 500 messages/s for 60 seconds | simulated down |

Each run creates its own paused replay run (`POST /v1/runs` with `start_paused: true`), sends
unique messages (so deduplication keeps them all) and writes `results/<scenario>.json`, which
must satisfy `contracts/schemas/data/loadtest.schema.json`. The file records the machine the
server ran on: measured on this machine for a local run (CPU, vCPUs from the cgroup quota,
RAM, OS), given with `LOADTEST_MACHINE` for a remote one.

## Running

```bash
cargo install oha --locked          # once
make db && make api                 # a server and its database, in other terminals
SIAGA_INGEST_TOKEN=... DATABASE_URL=postgres://siaga:siaga@localhost:5432/siaga make load
# one scenario: loadtest/run.sh steady
```

Against Render (the free instance has 0.1 CPU and 512 MB; report its numbers as they are):

```bash
SIAGA_API_URL=https://siaga-api.onrender.com SIAGA_INGEST_TOKEN=... LOADTEST_TARGET=render \
LOADTEST_MACHINE='{"cpu":"shared","vcpus":0.1,"ram_gb":0.5,"os":"Linux","provider":"Render free"}' \
loadtest/run.sh steady              # writes results/render_steady.json
```

With `DATABASE_URL` and `psql` available, the script also measures the decisions stored for the
run, the largest job-queue depth and the time the queue took to drain; otherwise those fields are
`null`. The two counting queries can be replaced with `LOADTEST_QUEUE_SQL` and
`LOADTEST_DECISIONS_SQL` if the schema differs (`:run_id` is substituted).

## Rules

- Commit only results of real runs, made from a clean work tree: `summarize.py` writes the
  commit with `-dirty` otherwise, which the production validator rejects.
- Never edit numbers in `results/` by hand; rerun instead.

## Files

| File | What it does |
| --- | --- |
| `run.sh` | Creates the run, generates bodies, runs oha, measures the queue, calls `summarize.py` |
| `bodies.py` | One unique `IngestMessage` per line for `oha -Z` |
| `summarize.py` | oha JSON report plus machine specs into a `LoadtestResult` |
| `tests/` | `make ops` |
