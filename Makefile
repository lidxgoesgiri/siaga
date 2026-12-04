COMPOSE := docker compose -f infra/docker-compose.yml

.PHONY: db api api-release web test lint contracts eval load image smoke parity tau ops

# Postgres on :5432 (infra/docker-compose.yml).
db:
	$(COMPOSE) up -d postgres

# API on :8080. Reads backend/.env when it exists; start from backend/.env.example.
api:
	cd backend && set -a && { [ ! -f .env ] || . ./.env; } && set +a && cargo run -p siaga-server

# The same, optimised: use it for make load (a debug build measures the debug build).
api-release:
	cd backend && set -a && { [ ! -f .env ] || . ./.env; } && set +a && cargo run --release -p siaga-server

# Frontend dev server; /v1, /healthz and /readyz are proxied to the API.
web:
	cd frontend && pnpm dev

test:
	cd backend && cargo test --workspace
	cd frontend && pnpm test
	cd ml && uv run pytest

lint:
	cd backend && cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings
	cd frontend && pnpm lint && pnpm typecheck
	cd ml && uv run ruff check . && uv run ruff format --check .

# Data files against their schemas, fixtures against their generator, and both type sets
# against the schemas.
contracts:
	uv run contracts/tools/validate.py --production
	uv run contracts/tools/make_fixtures.py --check
	cd frontend && pnpm check:contract
	cd backend && cargo test -p siaga-contract

# Leave-one-event-out evaluation (ml/).
eval:
	cd ml && uv run siaga-eval

# Load tests (loadtest/README.md): steady, 10x spike, 10x spike with the LLM down. Needs a
# running server (make api), oha and SIAGA_INGEST_TOKEN; writes loadtest/results/<scenario>.json.
load:
	loadtest/run.sh all

# The API image, as CI builds it (needs Docker).
image:
	docker build -f backend/Dockerfile --build-arg SIAGA_COMMIT=$$(git rev-parse HEAD) -t siaga-server .

# Playwright smoke test of a deployment: SIAGA_WEB_URL=... SIAGA_API_URL=... make smoke
smoke:
	node scripts/smoke-live.mjs

# Rust scores against the Python golden files in data/parity/.
parity:
	cd backend && cargo build --release --locked -p siaga-cli
	python3 scripts/ci/check_parity.py

# Thresholds recomputed from the committed calibration scores equal data/calibration/.
tau:
	scripts/ci/check_tau.sh

# Tests of loadtest/ and scripts/.
ops:
	uv run --with pytest --with 'jsonschema[format-nongpl]>=4.23' --with 'referencing>=0.35' pytest -q loadtest/tests scripts/tests
