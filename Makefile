COMPOSE := docker compose -f infra/docker-compose.yml

.PHONY: db api web test lint contracts eval load

# Postgres on :5432 (infra/docker-compose.yml).
db:
	$(COMPOSE) up -d postgres

# API on :8080. Reads backend/.env when it exists; start from backend/.env.example.
api:
	cd backend && set -a && { [ ! -f .env ] || . ./.env; } && set +a && cargo run -p siaga-server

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

# Load tests (loadtest/).
load:
	@echo "make load: not implemented yet" >&2 && exit 2
