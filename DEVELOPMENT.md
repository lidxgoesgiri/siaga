# Developing Siaga

How to run Siaga locally, reproduce its numbers and check a change. What it does, and how well, is in the [README](README.md).

## Requirements

- GNU make and [uv](https://docs.astral.sh/uv/)
- [rustup](https://rustup.rs/) (the toolchain is pinned in `backend/rust-toolchain.toml`)
- Node.js 22.22.2 or newer with pnpm 10
- Postgres 16, or Docker for `make db`
- [`oha`](https://github.com/hatoo/oha) for the load test

## Run it locally

```bash
(cd frontend && pnpm install)             # once
(cd ml && uv sync)                        # once; cargo fetches the Rust crates on first build
cp backend/.env.example backend/.env      # once; make api reads it
make db                                   # Postgres on port 5432
make api                                  # the API on port 8080
make web                                  # the frontend dev server, proxying API calls to port 8080
```

Each folder's README has its own commands: [`backend/`](backend/README.md), [`backend/crates/server/`](backend/crates/server/README.md), [`frontend/`](frontend/README.md), [`ml/`](ml/README.md), [`loadtest/`](loadtest/README.md) and [`contracts/`](contracts/README.md).

## Reproduce the evaluation

```bash
git clone https://github.com/lidxgoesgiri/siaga.git && cd siaga
make eval          # downloads HumAID and the embedding model, trains, calibrates, evaluates, writes the tables
git diff --stat    # what changed against the committed results
```

- `make eval` took 73 minutes on a 4-vCPU machine (most of it embedding 76,484 messages on the CPU), with about 220 MB of downloads in `data/raw/` and 400 MB of Python packages.
- It rewrites the committed result files with a new timestamp and commit. On a clean clone of this repository every number in the tables, the models and the calibration files came out identical, and only those two fields changed.
- It refuses to run without the pre-registration, and it never opens the lockbox (`uv run siaga-eval lockbox --confirm`, which refuses once `eval/results/lockbox.json` exists).

## Reproduce the load test

```bash
cargo install oha --locked --version 1.17.0
make db                                  # Postgres on :5432 (Docker), or point DATABASE_URL at your own
export DATABASE_URL=postgres://siaga:siaga@localhost:5432/siaga
export SIAGA_INGEST_TOKEN=$(openssl rand -hex 16)
SIAGA_RATE_PER_IP=1000000 make api-release &   # the server on :8080; wait until /readyz says ready
make load                                # three scenarios, about 13 minutes; writes loadtest/results/
```

- `SIAGA_RATE_PER_IP` lifts the per-client limit (600 requests a minute by default), which would otherwise measure the limiter instead of the pipeline.
- With `psql` on the path and `DATABASE_URL` set, `make load` also counts the decisions stored, the peak queue and the drain time.

## Every Makefile target

| Command | What it does |
|---|---|
| `make db` | Starts Postgres on port 5432 |
| `make api` | Runs the API on port 8080 (reads `backend/.env` when it exists) |
| `make api-release` | The same, optimised: use it for `make load` |
| `make web` | Runs the frontend dev server, proxying API calls to port 8080 |
| `make test` | Rust, frontend and Python tests |
| `make lint` | rustfmt, clippy, oxlint, `tsc` and ruff |
| `make contracts` | Checks every data file against its schema, the fixtures against their generator, and both type sets against the schemas |
| `make eval` | The evaluation, from download to tables |
| `make load` | The three load test scenarios; needs a running server, `oha` and `SIAGA_INGEST_TOKEN` |
| `make image` | Builds the API image as CI does (needs Docker) |
| `make smoke` | Playwright smoke test of a deployment: `SIAGA_WEB_URL=... SIAGA_API_URL=... make smoke` |
| `make parity` | Rust scores against the Python golden files in `data/parity/` |
| `make tau` | Thresholds recomputed from the committed calibration scores equal `data/calibration/` |
| `make ops` | Tests of `loadtest/` and `scripts/` |

## The parts

| Part | Where | Notes |
|---|---|---|
| Guardrail and MCP | `backend/crates/server` (`guardrail.rs`, `mcp.rs`) | The guardrail runs in the guarantee ticker and changes α in one transaction with its audit entry and events; the MCP server answers JSON-RPC 2.0 over Streamable HTTP from the same read models as `/v1`. |
| API, workers, SSE | `backend/crates/server` (axum, tokio, sqlx) | One binary. Jobs use `FOR UPDATE SKIP LOCKED` with leases, so a crashed worker's job is claimed again; receipts are immutable and inserted idempotently. `/healthz`, `/readyz`, Prometheus `/metrics`, JSON logs with a trace id per message. |
| Gate | `backend/crates/core` | fastembed (ONNX Runtime) on one dedicated thread with micro-batches, logistic regression and softmax, Clopper–Pearson bounds (statrs), audit draw recorded per receipt. |
| LLM | `backend/crates/llm` | Adaption, Gemini, Groq and OpenRouter, asked in that order when their keys are set, with a JSON schema, one repair attempt, a circuit breaker per provider, per-minute, per-run and per-day caps counted in Postgres, answers cached by text hash in memory and in Postgres; the message text is treated as data. |
| The two agents | `backend/crates/core/src/agent.rs`, `backend/crates/server/src/drafts.rs` | One job per case: at most four answers of the agent that writes, one search and two reviews by the second agent, every step saved as it happens, so the console shows it live and a restarted server starts the case over. The check, the rules and the state changes are plain code; two people who decide the same draft at once get one decision and one conflict. Each decision on a draft of the agents enters the run's record (`agents_decided`, `agents_corrected`), and `too_many_corrections` reads it with the bounds of the guarantee panel. |
| Sealed log | `backend/migrations/20261227000007_audit_chain.sql`, `scripts/verify_audit.py`, `frontend/src/console/log` | A trigger chains the entries of a run by their hashes; the script and the console check a copy, both tested on the log that a real server wrote, `contracts/fixtures/api/run-audit.txt`. |
| Geocoding and incidents | `backend/crates/geo` | GeoNames `cities15000` in memory, and incident clustering; no external API. |
| Contract types | `backend/crates/contract` | Serde types for every schema in `contracts/schemas/`; a test round-trips every fixture. |
| CLI | `backend/crates/cli` | `siaga-cli embed` (embeddings for training, the same code as the server), `siaga-cli score` (parity check), `siaga-cli planted-errors` (what the check on the agent catches) and `siaga-cli review-drafts` (what the second agent says about drafts whose flaw is known; one question to the LLM for each). |
| Training and evaluation | `ml/` (Python, uv) | scikit-learn, Clopper–Pearson thresholds, leave-one-event-out, baselines, the README tables. |
| Protocol and results | `eval/` | The pre-registration and the result files the tables are generated from. |
| Console and landing | `frontend/` (React, Vite, MapLibre GL) | A static site; the console streams one run over SSE. |
| Contracts | `contracts/` | JSON Schemas, OpenAPI and AsyncAPI; every committed data file is validated against them in CI. |
| Load tests | `loadtest/` | The `oha` scenarios, their runner and the committed results. |
| Local database | `infra/` | Docker Compose for a local Postgres. |
| A desk's own server | [`infra/desk/`](infra/desk/README.md) | Docker Compose for the site, the API and the database behind one sign-in, and a script that checks them from outside. |

Deployment: the API image is built and tested in GitHub Actions, pushed to GHCR and deployed to Render, with its Postgres on Neon. The landing and console are a static site on Vercel. Steps are in [`.github/DEPLOY.md`](.github/DEPLOY.md).

## CI/CD

Eleven GitHub Actions workflows. "Changes" means a pull request or a push to `main` that touches those paths.

| Workflow | Runs on | What it checks |
|---|---|---|
| `backend` | Changes to `backend/` or `contracts/` | rustfmt, clippy with warnings as errors, the workspace tests against Postgres 16, a test of the real embedding model, and that the committed sqlx query data matches the queries and the migrations |
| `frontend` | Changes to `frontend/` or `contracts/` | Contract types against the schemas, oxlint, `tsc`, unit tests, and the production build, which fails if fixture data would ship. Playwright runs the console end to end at 375, 768 and 1440 px, each with and without reduced motion, with axe |
| `ml` | Changes to `ml/`, the data and result folders, or `README.md` | ruff, pytest (with the README tables check and the contract check of every committed data file), and every τ recomputed from the calibration scores |
| `contracts` | Every pull request and push to `main` | Every data file against its schema in production mode, the fixtures against their generator, an OpenAPI lint and an AsyncAPI validation |
| `regression` | Every pull request and push to `main` | Rust scores match Python's on the golden message set (tolerance 1e-5), and τ recomputed from the committed calibration scores equals `data/calibration/` |
| `lighthouse` | Changes to `frontend/` or the data it shows; by hand | Lighthouse CI on the production build of the landing, median of 5 runs: performance ≥ 0.8 on mobile and ≥ 0.9 on desktop, accessibility ≥ 0.95, CLS ≤ 0.1, and on mobile LCP ≤ 2.5 s and TBT ≤ 200 ms |
| `ops` | Changes to `.github/`, `scripts/`, `loadtest/`, `render.yaml`, `Makefile` or `contracts/schemas/` | actionlint, shellcheck, ruff, a parse of `render.yaml`, and the tests of `loadtest/` and `scripts/` |
| `desk` | Changes to `infra/desk/`; by hand | shellcheck, then the setup of a desk's own server as its README says, with the published API image, and `check.sh` against it: what asks for a sign-in, what is open, whose name an action carries |
| `image` | Changes to `backend/` or `data/`; by hand | Builds the API image, starts it against Postgres 16 and checks `/healthz`. On `main` it pushes the image to GHCR and calls the Render deploy hook with that exact digest |
| `smoke` | After `image` succeeds on `main`; every 6 hours; by hand | Playwright in a fresh browser context against the live deployment: `/healthz`, the landing without console errors, `/console` opening directly |
| `uptime` | A 5-minute schedule, Dec 6 to Jan 9 (WIB); by hand | Pings `/healthz` and the landing. GitHub starts scheduled runs far less often, so each run is one sample of the uptime |

Vercel rebuilds the site on pushes to `main` that touch `frontend/`, `data/`, `eval/`, `loadtest/results/`, `contracts/schemas/` or `vercel.json`. The full pipeline is in [`.github/DEPLOY.md`](.github/DEPLOY.md).
