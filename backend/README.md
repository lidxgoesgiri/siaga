# Siaga backend

Rust 1.97 (pinned in `rust-toolchain.toml`), one Cargo workspace. The server is axum on tokio, with Postgres for messages, jobs and decisions.

| Crate | Contents |
|---|---|
| `crates/contract` | Serde types for every schema in `contracts/schemas/`. `tests/fixtures.rs` round-trips every file in `contracts/fixtures/` |
| `crates/core` | Embedding, classifier scores, the certified gate and Clopper–Pearson bounds; the check of the incident agents' drafts and the rules that write one without a model (`agent.rs`); the traits `Gate`, `Embedder`, `Extractor`, `Geocoder` and `Clusterer` |
| `crates/server` | HTTP API, SSE stream and workers (`siaga-server` binary) |
| `crates/llm` | LLM extraction, doubt-band promotion and the steps of the incident agents (one writes, one reviews), through Adaption, Gemini, Groq or OpenRouter |
| `crates/geo` | Offline geocoding with GeoNames and incident clustering |
| `crates/cli` | `siaga-cli embed`, `siaga-cli score`, `siaga-cli planted-errors` and `siaga-cli review-drafts`, with the same code as the server |

The gate decides from the classifier alone. `crates/core` must not depend on `crates/llm`, and an `Extractor` can only promote a message into the queue, never remove one. The agent only drafts: a report gets a team when a person decides.

## Commands

Run them in `backend/`.

| Command | What it does |
|---|---|
| `cargo run -p siaga-server` | Starts the API on `PORT` (default 8080) |
| `cargo test --workspace` | All tests, including the contract round trip |
| `cargo clippy --workspace --all-targets -- -D warnings` | Lints |
| `cargo fmt --all --check` | Formatting |

Settings come from environment variables; `.env.example` lists them. Secrets (`SIAGA_INGEST_TOKEN`, `ADAPTION_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`) are never committed: set them in your shell for local runs and in Render for the deployment.

## Contract types

A schema change goes in `contracts/schemas/` first, then here: the type name equals the schema's `title`, objects reject unknown fields, nullable fields are `Option` and serialise as `null`, and optional request fields are skipped when absent. `cargo test -p siaga-contract` fails when a schema has no type or a fixture does not survive a round trip.
