# Siaga

Disaster-message triage with a stated limit on missed urgent messages.

During a disaster, dispatchers cannot read every post. Siaga scores each incoming message with a small classifier and puts it in the dispatcher's queue when its score clears a threshold. The threshold is chosen on held-out labelled messages so that, with 95% confidence, at most α of urgent messages are missed (α is 2%, 5% or 10%), as long as new messages resemble the calibration data. An LLM fills in structured fields for queued messages and may move a borderline message up into the queue; it never takes one out, so an LLM outage leaves that limit intact.

Built for the [Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/). This is a work in progress: there are no evaluation results yet, and this README will only show numbers that come from result files committed to the repository.

## Repository layout

| Folder | Contents |
|---|---|
| `backend/` | Rust workspace: API server with SSE, core logic (embedding, classifier, certified gate), LLM and geocoding crates, CLI |
| `frontend/` | React single-page app: the landing page and the operations console |
| `ml/` | Python: training, calibration and evaluation |
| `contracts/` | JSON Schemas, OpenAPI and AsyncAPI specs, fixtures and the data-file validator |
| `data/`, `eval/`, `loadtest/` | Committed result files; each one validates against `contracts/schema-map.json` |
| `infra/` | Docker Compose for a local Postgres |
| `scripts/` | Repository scripts |
| `docs/` | Build log |

Design tokens and rules for both screens are in [DESIGN.md](DESIGN.md).

## Development

Requirements: [rustup](https://rustup.rs/) (the toolchain is pinned in `backend/rust-toolchain.toml`), Node.js 22.22.2 or newer with pnpm 10, [uv](https://docs.astral.sh/uv/), Docker and GNU make.

| Command | What it does |
|---|---|
| `make db` | Starts Postgres on port 5432 |
| `make api` | Runs the API on port 8080 (reads `backend/.env` when it exists) |
| `make web` | Runs the frontend dev server, proxying API calls to port 8080 |
| `make test` | Rust, frontend and Python tests |
| `make lint` | rustfmt, clippy, oxlint, `tsc` and ruff |
| `make contracts` | Checks every data file against its schema and both type sets against the schemas |

Install dependencies once with `pnpm install` in `frontend/` and `uv sync` in `ml/`; cargo fetches the Rust crates on first build. Each folder's README has its own commands.

Health endpoints: `GET /healthz` reports the version and commit; `GET /readyz` will check the database and the model.

## Deploy

The API runs on Render from the image CI pushes to GHCR; the landing and console are a Render
Static Site. `render.yaml` is the Blueprint, and the one-time steps, settings and checks are in
[`.github/DEPLOY.md`](.github/DEPLOY.md).

## Credits

Data, models, fonts and libraries are listed in [CREDITS.md](CREDITS.md). The HumAID dataset is licensed CC BY-NC-SA 4.0, so Siaga is a non-commercial demo.
