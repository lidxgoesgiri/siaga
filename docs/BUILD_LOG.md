# Build log

Siaga was built December 1–7, 2026. Work ran in sessions: a bootstrap that froze the contracts (S0),
six parallel sessions (S1 server, S2 core logic, S3 ML and evaluation, S4 console, S5 landing,
S6 build, CI and deploy) an integration session (S7), and a docs and submission session (S8). This file joins their logs, which stay
in `docs/build-log/` as written; each lists what was done, what was not, requests and decisions.

| Session | Log |
|---|---|
| S0: bootstrap and contracts | [`docs/build-log/s0.md`](build-log/s0.md) |
| S1: API server in Rust | [`docs/build-log/s1.md`](build-log/s1.md) |
| S2: core logic in Rust | [`docs/build-log/s2.md`](build-log/s2.md) |
| S3: ML training and evaluation | [`docs/build-log/s3.md`](build-log/s3.md) |
| S4: operations console | [`docs/build-log/s4.md`](build-log/s4.md) |
| S5: animated landing page | [`docs/build-log/s5.md`](build-log/s5.md) |
| S6: build, CI and deploy | [`docs/build-log/s6.md`](build-log/s6.md) |
| S7: integration | [`docs/build-log/s7.md`](build-log/s7.md) |
| S8: docs and submission | [`docs/build-log/s8.md`](build-log/s8.md) |
| Deploy: live checks | [`docs/build-log/deploy.md`](build-log/deploy.md) |
| Landing polish and credits | [`docs/build-log/landing-polish.md`](build-log/landing-polish.md) |
| API outage after the deploy | [`docs/build-log/outage.md`](build-log/outage.md) |

## S0: bootstrap and contracts

Dec 3, 2026. Delivered as a pull request to `main` instead of a direct push.

### Done

- **Layout.** The repo follows the lablint layout: `backend/` (Cargo workspace) and `frontend/` (Vite app) are separate projects, each with its own README, `.env.example` and toolchain; `ml/`, `contracts/`, `data/`, `eval/`, `loadtest/`, `infra/`, `scripts/` and `docs/` sit at the root. The mapping from the session prompts' paths is in `../siaga-notes/RULES.md`.
- **Contracts, frozen.** JSON Schema 2020-12 for every API body, SSE payload and data file (`contracts/schemas/`), `openapi.yaml` (OpenAPI 3.1, Redocly lint clean), `asyncapi.yaml` (AsyncAPI 3.0, valid), `schema-map.json` (which schema each committed file must satisfy), `tools/validate.py` (schemas plus invariants a schema cannot express, and the production guard) and `tools/make_fixtures.py` (all fixtures from one seeded simulation, standard library only).
- **Fixtures.** 32 files in `contracts/fixtures/`, every one with `"fixture": true`: the data files (event catalog, stats, model, calibration, replay, golden scores, leave-one-event-out results, hero sample, load test, phone-mask cases), example bodies for every endpoint, and `sse/mock-run.ndjson`, a recorded run with all 8 event kinds (251 events, including an LLM promotion, three dispatcher actions, a simulated LLM outage and an alpha change).
- **Backend.** Workspace with `siaga-contract` (serde types for every schema; a test round-trips every fixture and checks that every schema has a type named after its title), `siaga-core` (traits `Gate`, `Embedder`, `Extractor`, `Geocoder`, `Clusterer` with documented signatures; `ClassifierGate`, `FastEmbedder`, `cp_upper` and `cp_lower` with `todo!()` bodies), `siaga-llm` and `siaga-geo` (stub implementations), `siaga-server` (`/healthz` and the JSON error format for unknown routes, JSON logs, graceful shutdown on SIGTERM) and `siaga-cli` (`embed` and `score` parse their arguments, then exit 2).
- **Frontend.** React 19, React Router 8, TypeScript 7, Vite 8, Tailwind 4, shadcn (`components.json` with the Aceternity and Animate UI registries), Fontsource fonts, design and motion tokens, routes `/` and `/console` (lazy chunk), the fixture guard that fails a production build, and `src/contract/` (types generated from the schemas by `pnpm gen:contract`, plus the SSE event map and `parseRecording()`).
- **ML.** `ml/` uv project: provenance helper (`commit`, `generated_at`, `fixture`), the phone masking rule, a `siaga-eval` entry point that exits 2, and tests that validate every committed data file.
- **CI.** `.github/workflows/`: `backend` (fmt, clippy, tests), `frontend` (generated types up to date, lint, typecheck, tests, build), `ml` (ruff, pytest), `contracts` (validator in production mode, fixtures up to date, OpenAPI and AsyncAPI lint).
- **Repo files.** `Makefile` (`db`, `api`, `web`, `test`, `lint`, `contracts`, `eval`, `load`), `README.md`, `CREDITS.md`, `DESIGN.md`, `scripts/worktrees.sh`.

Checks run before pushing, all passing:

| Check | Result |
|---|---|
| `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings` | clean |
| `cargo test --workspace` | 20 tests pass |
| `pnpm check:contract`, `pnpm lint`, `pnpm typecheck`, `pnpm build` | pass; main chunk 101.94 kB gzip, console in its own chunk |
| `pnpm test` | 48 tests pass |
| `uv run pytest` in `ml/`, ruff | 12 tests pass, clean |
| `uv run contracts/tools/validate.py --production` | 32 files, 0 problems |
| `uv run contracts/tools/make_fixtures.py --check` | 0 stale |
| Redocly 2.87.0 lint, AsyncAPI CLI 6.3.1 validate | valid |

### Not done

- **Worktrees on your machine.** Run `scripts/worktrees.sh` in your clone after this branch is merged: it creates `../siaga-s1` to `../siaga-s6` on branches `s1-server`, `s2-core`, `s3-ml`, `s4-console`, `s5-landing` and `s6-devops` from `origin/main`, and refuses a base without the contracts. The worktrees made here live in a temporary container and are gone with it.
- **No registry components installed.** The shadcn, Aceternity and Animate UI registries were unreachable from the build container; `components.json` is ready for `pnpm dlx shadcn add` on a machine that can reach them.
- **Nothing deployed.** Docker, `render.yaml` and deploy are S6's.

### Requests

- **Code licence (you).** No licence is chosen, so `openapi.yaml` has no `license` field and the README none. Pick one; the HumAID data stays CC BY-NC-SA 4.0 either way.
- **Secrets (you, when S6 deploys).** In Render: `DATABASE_URL`, `SIAGA_INGEST_TOKEN` (generate a long random value) and `OPENROUTER_API_KEY`. GitHub Actions needs no secret yet.
- **Network for later sessions.** These hosts were unreachable from the cloud container that ran S0: `huggingface.co` (HumAID download, S3), `download.geonames.org` (S2), `openrouter.ai` (S2, S3), and the component registries above (S4, S5). Sessions on your laptop are not affected; a cloud session needs them allowed in its environment.
- **Session notes (you).** `../siaga-notes/` was written in the temporary container that ran S0 and is not part of the repo. Save the updated `RULES.md`, handed over with the S0 report, as `../siaga-notes/RULES.md` next to your clone; its layout table maps the prompts' paths to this repo.

### Decisions

- **Pull request instead of a push to main**, as asked. `scripts/worktrees.sh` therefore branches from `origin/main` after the merge rather than from the bootstrap branch.
- **Commit identity.** Commits use the repo-local identity of the repository's first commit.
- **Synthetic fixtures.** Fixture events are named `synthetic_*` and every number in them comes from the seeded simulation, so they cannot be mistaken for HumAID results. They are never shown as results: production builds and `--production` validation reject `"fixture": true`.
- **Phone masking rule.** Candidates are leftmost-first, non-overlapping matches of `\+?\(?[0-9][0-9 ().\-]*[0-9]`; a candidate with at least 9 digits and no ASCII letter, digit or underscore on either side becomes `[phone]`. No look-around, so Python `re` and Rust `regex` agree. Python's implementation is `siaga_ml.privacy.mask_phones`; the Rust one is S1's or S2's.
- **Read share can fall as alpha grows.** With the OR gate, a guarantee that becomes certifiable only at a larger alpha (k = 0 at that alpha) can bring a very low tau and raise the read share. One fixture tuning showed it. S3 should look at this on real calibration data before the dial shows read shares.
- **Contract types.** Rust type names equal the schema titles (a test enforces it), so Rust and TypeScript use the same names. The TypeScript generator bundles all schemas into one document first, so each shared type is declared once; the SSE envelope is typed by hand as a union over the event map.
- **Toolchains.** Rust pinned to 1.97.0 (`backend/rust-toolchain.toml`); Node `>=22.22.2` in `engines`, CI on Node 24; Python `>=3.12`.
- **OpenAPI servers.** The deployed host is a placeholder (`siaga.invalid`) until S6 knows the Render URL. AsyncAPI stays on 3.0.0 although 3.1.0 exists, since every tool here validates 3.0.0.
- **DESIGN.md open points** (from the UI spec): the footer wordmark stays gray although the spec tints it yellow; a new P0 card animates for 240 ms in the console table but the token is 360 ms; promoted cards have no red edge because red in the console means "passed the gate". S4 and S5 decide.
- **Animate UI licence.** `@animate-ui/react` is MIT with the Commons Clause (no selling). Fine for a non-commercial demo; listed in `CREDITS.md`.

## S1: API server in Rust

Dec 4, 2026. Branch `s1-server`.

### Done

- **Schema** (`backend/migrations/20261204000001_initial.sql`): every table of the data model
  (`events`, `runs`, `messages`, `jobs`, `decisions`, `extractions`, `places`, `incidents`,
  `incident_messages`, `actions`, `audit_labels`, `calibrations`, `audit_log`) plus `run_events`,
  the per-run event log behind the stream. Run-scoped rows cascade with their run. `decisions`
  refuses updates and `audit_log` refuses updates and deletes (trigger).
- **Server** (`backend/crates/server/`, see its README): axum app, configuration from the
  environment, JSON logs with a request id on every response, error body and log line, `/healthz`,
  `/readyz` (database and model), `/metrics` (Prometheus: ingest, decisions, job queue depth per
  kind and status, per-stage latency, LLM calls, tokens and cost, extractions by status,
  promotions, rate-limit and backpressure counts, open streams).
- **Ingest**: `POST /v1/messages` (bearer token compared through SHA-256 digests in constant time;
  one message or up to 500; 4 KB per text, 1 MB per body, both 413; dedup on (run, hash of source,
  text and sent_at) and on (run, source, external_id), also inside one batch; 429 with
  `Retry-After` when the gate queue is deeper than `SIAGA_MAX_QUEUE_DEPTH`) and
  `POST /v1/runs/{id}/messages` (origin `live`, 10 per minute per run).
- **Job queue**: `FOR UPDATE SKIP LOCKED` claims with a lease; an expired lease is claimed again;
  failures back off exponentially and park as `failed` after 5 attempts; `LISTEN/NOTIFY` wakes the
  workers and the streams (with a 0.5 to 1 s poll as a fallback). Shutdown on SIGTERM stops the
  claims, finishes the batch in hand and closes the streams.
- **Runs**: create (event, speed 1 to 600, alpha; 422 for an alpha that is not selectable),
  get, pause, resume, stop, speed, alpha, llm. At most 5 playing or paused, else 429
  `too_many_runs` with `Retry-After` (time until the soonest playing run ends, 5 to 600 s);
  deleted 24 h after creation; a run paused for 30 min is stopped so it frees its slot. Every
  control goes to the audit log.
- **Replay** at the original pace times the speed, from the stored position, so a restart
  continues where it was; event time and message order follow the corpus.
- **Gate worker** through the `Gate` and `Embedder` traits: one embed call per batch, the receipt
  (model and calibration versions, alpha, both taus, scores, g, latency, audit rate and seed),
  the 3% audit draw below the line (deterministic in the seed and the message id, so a retried
  batch draws the same), the dataset label of audited replay messages into `audit_labels`, and
  `extract` jobs for queue cards and the doubt band.
- **Alpha change**: the line is drawn at read time from stored scores, so a change re-gates every
  unactioned message without touching a receipt; actioned cards stay in the queue; the stream
  gets `queue.snapshot` and `guarantee.updated`.
- **Guarantee panel**: both guarantees with the calibration entry and the running miss rate from
  the dataset labels, with one-sided Clopper–Pearson bounds at the entry's delta; alarm when the
  lower bound exceeds alpha. Sent at most 4 times per second per run, when decisions changed.
- **SSE**: per-run sequence ids; a new connection gets `run.state`, `llm.state`, `queue.snapshot`
  and `guarantee.updated` at the head id, then the log; `Last-Event-ID` replays the missed events,
  more than 1,000 behind gets a fresh snapshot; keep-alive comment every 15 s; the stream ends when
  its run is deleted.
- **Actions** with `Idempotency-Key` (201, same key and body 200, same key other body 409, unique
  index against races); `wrong_class` becomes a dispatcher audit label; `action.applied`, and
  `incident.upserted` when the card belongs to an incident.
- **Summary search**: below the line, newest first, case-insensitive over the masked text (LIKE
  wildcards escaped), class filter, cursor paging.
- **LLM and incidents** wired through `Extractor`, `Geocoder` and `Clusterer` (extraction status,
  promotion only upward, `extraction.done`, geocoding inside the event's box, `incident.upserted`
  with open urgent counts), and `PUT /llm` for the simulated outage.
- **Phone masking** with the shared rule; every case in `phone-mask-cases.json` passes. Only the
  masked text is shown, searched or sent to the LLM.
- **Limits and CORS**: per-IP limit on `/v1` (GCRA, `X-Forwarded-For` only from trusted proxies,
  IPv6 keyed by /64), per-run limits on typed messages, actions and run controls, per-client limits
  on active runs (2), run creations (10/h), typed messages and open streams (6, 200 in total); a run
  still playing an hour after creation is stopped; CORS echoes only the configured static-site origin,
  with `Content-Type`, `Idempotency-Key` and `Last-Event-ID`.
- **sqlx offline data** in `backend/.sqlx/`; the workspace builds and lints with no database.

Checks run before pushing:

| Check | Result |
| --- | --- |
| `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` | clean, with and without a database (`SQLX_OFFLINE=true`) |
| `cargo test -p siaga-server` with Postgres 16 | 32 tests pass (6 unit, 9 without a database, 17 with one); the first 30 passed three runs in a row |
| `cargo test --workspace --locked` without `DATABASE_URL` | passes; the 17 database tests print `skipped` |
| `cargo sqlx prepare --workspace --check` | up to date |
| Replay to curl | `siaga-server` with `SIAGA_DEV_DOUBLES=1` on the fixture event at 600x: `curl -N /v1/runs/{id}/stream` printed the four state events, then `message.decided`, `extraction.done`, `guarantee.updated` and `run.state` as the run played |

The reliability test (`a_worker_killed_mid_run_loses_no_message`): a replay at 600x feeds a run;
worker A claims a batch and hangs inside it (its embedder never answers), then its task is
aborted; worker B, a separate app state on the same database, takes the batch again when the
1 s lease runs out. All 600 messages end with exactly one receipt and one `message.decided`
event, no gate job is left, and the run stops at the end of the corpus.

### Not done

- **Real gate and embedder at runtime.** `siaga-core`'s `ClassifierGate`, `FastEmbedder` and
  `stats` are still `todo!()` (S2). The binary uses them by default; until S2 merges, run with
  `SIAGA_DEV_DOUBLES=1` (hash embedder plus `dev::ReferenceGate`, the gate as the contracts define
  it). The server computes Clopper–Pearson bounds with its own `stats.rs` (statrs); S7 may switch
  it to `siaga_core::stats` once that exists.
- **LLM and geo at runtime.** `siaga-llm` and `siaga-geo` are stubs: with `OPENROUTER_API_KEY` set
  the binary would call `OpenRouterExtractor::new` and panic, so leave the key unset until that
  crate is implemented (extraction then reports `breaker`, reason `auth`). Same for
  `SIAGA_GEONAMES_PATH`. The LLM limits (15/min, 20 per run, 50 per day; concurrency = extraction
  workers) come from `SIAGA_LLM_*`; retries are fixed at 2.
- **Incidents after a restart.** Clusterers live in memory per run; after a restart new messages
  start new incidents next to the stored ones.
- **Load numbers.** Nothing measured yet; S6's load test reports throughput and latency.
- **MCP endpoint** (Could): `POST /mcp` answers 404 as the contract allows.
- **Security review follow-ups not done** (review run on the diff by a separate reviewer agent; the
  high and medium findings are fixed, see Decisions): `/metrics` is public (no message text or
  secrets, but it shows load); serde error messages in 400 bodies can quote the client's own
  input; nothing warns when `X-Forwarded-For` arrives while `SIAGA_TRUSTED_PROXIES=0`.
- **Switch to S2's helpers at integration (S7).** `s2-core` adds `siaga_core::{gate_value,
  audit_draw, mask_phones, stats}` and changes `siaga_llm::OpenRouterConfig` (build it with
  `OpenRouterConfig::from_env()`); `main.rs` still builds the old shape, so that call must change
  on merge. Call `OpenRouterExtractor::forget_run` when `maintenance::expire` deletes runs, and
  consider `siaga_llm::{cache_key, prime_cache, cached}` for the Postgres text-hash cache (no table
  for it yet: `extractions` is per message).

### Requests

- **CI (S6).** Postgres 16 service for the backend job with `DATABASE_URL` pointing at a role
  with `CREATEDB` (tests create one database each), `SIAGA_REQUIRE_DB=1` so a missing database
  fails, and `SQLX_OFFLINE=true` on every cargo step (otherwise the sqlx macros try the empty CI
  database at compile time). No migration step is needed: tests and the server run the embedded
  migrations. Optional: `cargo sqlx prepare --workspace --check` with sqlx-cli 0.8.6.
- **Deploy (S6, owner).** The image needs `SIAGA_DATA_DIR` (and `SIAGA_FIXTURE_DIR` if fixtures
  are wanted outside production) set to absolute paths, `SIAGA_ENV=production` on Render once
  real data is committed, `SIAGA_TRUSTED_PROXIES=1` on Render, `SIAGA_ALLOWED_ORIGIN` = the Static
  Site origin, and `SIAGA_COMMIT`. Render Postgres connections need TLS: append `?sslmode=require`
  to `DATABASE_URL` if Render's URL lacks it.
- **Secrets (owner).** Render: `DATABASE_URL`, `SIAGA_INGEST_TOKEN` (long random value),
  `OPENROUTER_API_KEY` (only after `siaga-llm` is implemented). GitHub Actions needs none.
- **`backend/.env.example` (S7).** Edited here at S2's and S6's request; check it on merge.
- **S2.** `ClassifierGate::decide` is also called by the read models with
  `ClassProbabilities::default()` in `Scores` (only s0 and s1 are stored per card); it must decide
  from s0 and s1 alone, as the contract defines. `FastEmbedder::embed` is called with whole
  batches (up to `SIAGA_GATE_BATCH`, 64).

### Decisions

- **Security review fixes.** Open SSE streams were unbounded (each polls the database), so they are
  capped per client and in total and poll every 5 s instead of 1 s, ending a minute after the run
  stops. One client could hold all 5 slots with 1x runs, so active runs per client are capped and a
  run playing for over an hour is stopped. Alpha toggling appended a full snapshot each time, so run
  controls have a per-run limit. Per-IP keys use the IPv6 /64. Typed messages are limited per
  client too, so creating runs cannot drain the shared LLM budget.
- **Env names agreed with S2 and S6**: `SIAGA_EMBED_CACHE` (embedding model; S6's image sets
  `/opt/siaga/models`), `SIAGA_GEONAMES_PATH`, `SIAGA_LLM_PER_MINUTE`, `SIAGA_LLM_PER_RUN`,
  `SIAGA_LLM_PER_DAY` (S2's names). `backend/.env.example` (S0's file) lists them at S2's and S6's
  request; it no longer lists `SIAGA_MODEL_PATH` and `SIAGA_CALIBRATION_PATH`, which nothing reads:
  model and calibration files live under `SIAGA_DATA_DIR`.
- **Tables the load test counts** (S6): incoming messages in `messages`, receipts in `decisions`
  (one per message), pending work in `jobs` (kind `gate`, status `queued`/`running`/`failed`).
  `/healthz` touches no database and reports `SIAGA_COMMIT`.

- **sqlx 0.8.6, not 0.9.** 0.9.1 came out recently with API changes; 0.8.6 is the known quantity
  under the deadline. The other new dependencies are also on established majors (tower-http 0.6,
  metrics 0.24 with the Prometheus exporter 0.17, governor 0.10, statrs 0.18, rand 0.9). Server-only
  dependencies sit in the server's `Cargo.toml`, not the workspace table, to keep merges small.
- **Reference data is upserted at startup**, not in a migration: `events` and `calibrations` are
  copied from the loaded data files (with the calibration file's SHA-256), since migrations cannot
  read files.
- **One event log, two wake-ups.** Events are rows in `run_events`, appended in the transaction of
  the change they describe; the stream reads the log. `NOTIFY` and an in-process notify wake
  streams, and a 1 s poll covers lost notifications. This is what makes `Last-Event-ID` replay and
  multi-instance work.
- **Snapshot ids.** The four state events of a new connection carry the run's latest sequence id
  instead of new ids, so they are not appended to the shared log; a client resuming with that id
  gets everything after it.
- **Queue membership** = passes at the current alpha, or promoted, or actioned. The same predicate
  drives the queue, the summary, the audit lane and the running miss rate.
- **Running miss rate at the current alpha** from stored scores (a P0 message counts as missed when
  it is below the line now and was neither promoted nor actioned), with the calibration entry's
  delta (the overall delta already split in two in the file).
- **Audit draw** = SHA-256(seed, message id) below the rate, only for messages below the line.
  Reproducible from the receipt and stable under retries.
- **Doubt band** for LLM promotion: g from 0.8 to 1 (`SIAGA_DOUBT_BAND`), a builder choice.
- **Idle runs**: a run paused for 30 min is stopped so juries who leave a tab do not hold slots.
- **Dedup scope**: per run. A replayed tweet uses source `humaid` and its tweet id as external id.
- **Live messages' `t`**: the run's current event time.
- **Tests without a database pass with a notice** unless `SIAGA_REQUIRE_DB=1`, so CI stays green
  until it has a Postgres service.
- **No contract changes.** Everything fits the frozen schemas.

## S2: core logic in Rust

Dec 4, 2026. Branch `s2-core`, started from the bootstrap commit a593e8f. Crates: `siaga-core`, `siaga-llm`, `siaga-geo`, `siaga-cli` (in `backend/crates/`).

### Done

- **Clopper–Pearson** (`siaga_core::stats`): `cp_upper` and `cp_lower` use `statrs` (`inv_beta_reg`). With n = 149, k = 0 and δ = 0.05 the upper bound is 0.019905, which is below 0.02 and equals the closed form 1 − δ^(1/n). n = 148 is not enough. At δ/2, 183 positives pass and 182 do not, as the PRD says. All six `ucb` values in the calibration fixture (computed with scipy) match to 1e-6. Also in this module:
  - `certify_threshold`: the fixed-sequence scan, picking the largest τ whose upper bound is ≤ α.
  - `MissMonitor`: the running miss rate with both bounds. Its alarm fires only when the lower bound is above α.
- **Classifier gate** (`ClassifierGate`):
  - **Loading:** checks that the model and calibration files belong together. That covers `model_id`, ten distinct classes, `coef` row lengths, the scaler, the P0 and requests classes, and that each certified τ is in (0, 1]. The scaler is folded into the weights.
  - **Scoring:** a softmax in f64 gives s0 (sum of the model file's `p0_classes`) and s1 (the requests class, capped at s0).
  - **Alpha options:** a value is selectable when at least one guarantee is certifiable. When neither is, the calibration's reasons are passed on.
  - **Gate value:** `gate_value` gives g = max(s0/τ0, s1/τ1) over the active guarantees. `passed` comes from the comparisons themselves, and g is nudged so that g ≥ 1 always agrees with `passed`.
  - **Fixture check:** all 24 messages in the golden fixture match within the 1e-5 tolerance.
- **Embedder** (`FastEmbedder`): fastembed 7.8 runs `AllMiniLML6V2` on one dedicated thread, with ONNX Runtime on 1 intra-op thread and truncation at 256 tokens.
  - **Micro-batching:** concurrent `embed` calls share micro-batches of up to `max_batch` texts, and each caller gets its own vectors back in order.
  - **Errors and shutdown:** an error reaches every caller in the failed batch, and the thread keeps running. Dropping the embedder stops the thread. Vectors are checked (length, finite) and L2-normalised.
  - **Model files:** they are loaded from a configurable cache directory (Hugging Face layout) and downloaded there when missing.
  - **Real-model test:** passes here. Paraphrases score above 0.7 cosine and an unrelated text below 0.3, and a text embeds the same alone and inside a padded batch (to 1e-5).
- **Receipts and audit** (`siaga_core::receipt`):
  - `receipt()` builds the contract `Receipt`, and `receipt_is_consistent()` re-derives g and `passed` from it.
  - `audit_draw(seed, message_id, rate)` is deterministic per (seed, message), and its rate checks out over 100k ids.
- **Phone masking** (`siaga_core::privacy::mask_phones`): the same rule as `siaga_ml.privacy`. It passes every case in `contracts/fixtures/data/phone-mask-cases.json`.
- **CLI:**
  - `siaga-cli embed --input <txt|jsonl> [--output] [--cache-dir|SIAGA_EMBED_CACHE]` writes NDJSON `{"id","embedding"}` lines.
  - `siaga-cli score --model ... (--input ... | --embeddings ...) [--calibration ... --alpha 0.05]` writes `{"id","s0","s1","probs"[,"g","passed"]}` lines, with probabilities in the model's class order.
  - Both use the server's code paths, and a smoke test with the real model passed.
- **Parity test** (`crates/cli/tests/parity.rs`): the fixture is always checked. When `data/parity/*.json` exists (or the file named by `SIAGA_PARITY_FILE`), each text is checked end to end: embedded with the real model, then scored with `data/models/<model_id>.json`. Probabilities, s0 and s1 must match within the file's `tolerance`, and the first 8 embedding values within 1e-4.
- **LLM** (`OpenRouterExtractor`, tested against a local axum mock server, 18 tests):
  - **Request:** strict `json_schema` output with `provider.require_parameters`, `max_tokens` 512 and temperature 0. The schema is written by hand, with no `minimum` or `format`. The message text goes between `<message>` delimiters, and a closing delimiter inside the text is defused.
  - **JSON-mode fallback:** used when the model rejects strict output (400 or 404 that mention structured outputs or "No endpoints found"). The model is remembered as JSON-mode afterwards.
  - **Invalid answers:** an answer that fails validation gets one repair request, then is marked `failed`.
  - **Retries:** at most 2 retries. A 5xx or timeout is retried on the same model once with backoff and jitter, then moves to the fallback model. An upstream 429 moves to the fallback model straight away.
  - **Errors that are not retried:**
    - A 400 is not retried.
    - A 401 or 403 opens the breaker with reason `auth`.
    - A daily-quota 429 (or 402) opens the breaker with reason `quota` until 00:00 UTC.
  - **Breaker:** opens after 5 failures in a row, or when more than 50% of the last 20 calls failed. It stays open for 30 s, then lets one probe through.
  - **Limits:**
    - 15 requests per minute (sliding window; callers wait for a slot).
    - 4 requests in flight.
    - 20 requests per run.
    - A daily quota that failed requests also count against.
  - **Cache:** answers are cached by the SHA-256 of the text and served with origin `cache`.
  - **Promotion:** only a `Promotion` request whose answer says `emergency` is promoted, so nothing is ever demoted.
  - **Outages:** a simulated outage is per run. Without a key or model, every call returns `breaker`/`auth` and nothing is sent.
- **Geo:**
  - **Geocoder** (`GeoNamesGeocoder`): holds `cities15000` in memory with an n-gram name index (up to 4 words), limited to the event's bounding box. It skips a stoplist of common English words and code-like alternate names. The best match is the longest name, then the largest population. The confidence formula is documented on the type. The full file loads in under 2 s.
  - **Clusterer** (`OnlineClusterer`): a message joins the nearest incident within the radius and time window. Its center is a running mean, and `count` holds unique reports only: a message with cosine similarity of at least `duplicate_similarity` to an existing member is a repeat. Priority is `urgent` when there is an open urgent message. Assigning the same message twice is idempotent.
  - **Tests:** use a committed 23-line GeoNames excerpt (CC BY 4.0, credited in `crates/geo/tests/data/README.md`).

Checks, run in `backend/` before the last push:

| Check | Result |
|---|---|
| `cargo fmt --all --check` | clean |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | clean (also `-p siaga-core --no-default-features`) |
| `cargo test --workspace --locked` | all pass: core 27, cli 4, llm 31, geo 30, plus the existing contract and server tests; 2 ignored |
| `cargo test -p siaga-core --test embed_model -- --ignored` | passes with the real all-MiniLM-L6-v2 |
| geo full-file test (`GEONAMES_CITIES15000=... -- --include-ignored`) | passes with the real `cities15000.txt` (34,258 lines) |

### Not done

- **Parity on real data.** S3 has not committed a golden file, so the parity test has only run against the 24-message fixture, not the 2,000-message set. The test picks up `data/parity/*.json` automatically.
- **No live OpenRouter call.** The host and its docs are blocked from this container, and there is no key. The parameter names follow the PRD's "Strategi LLM" and are unverified (see Decisions).
- **Clustering thresholds not checked on data.** The defaults (10 km, 6 h, similarity 0.9) are the builder's choice and have not been checked against sampled HumAID messages.
- **LLM cache is in memory only.** The Postgres cache by text hash is the server's job: `siaga_llm::cache_key`, `prime_cache` and `cached` are there for it.
- **No cross-check against Python `sentence-transformers`.** Siaga's own consistency comes from S3 embedding through `siaga-cli embed`.

### Requests

- **S6 (Docker image):**
  - **TLS libraries.** The `ort` build script downloads ONNX Runtime from cdn.pyke.io, so the build stage needs network. fastembed and reqwest use native TLS: install `pkg-config` and `libssl-dev` in the build stage, and `libssl3` and `ca-certificates` in the runtime image.
  - **Shared libraries.** Check the final binary with `ldd` for a shared `libonnxruntime`.
  - **Model.** Bake it in by running `siaga-cli embed` once during the build, with `SIAGA_EMBED_CACHE=/app/models/fastembed`, and set the same variable at runtime (about 87 MB).
  - **GeoNames.** Download `https://download.geonames.org/export/dump/cities15000.zip`, unzip `cities15000.txt` into the image (e.g. `/app/data/geonames/`) and point the server at it, e.g. `SIAGA_GEONAMES_PATH` (S1 names it).
- **S6 (CI):**
  - Cache `data/raw/fastembed`. Once S3 commits `data/parity/*.json`, `cargo test` downloads the model from Hugging Face for the real parity test.
  - Optionally run `cargo test -p siaga-core --test embed_model -- --ignored`.
- **S6/S7 (`.gitignore`, which I do not own):** add `.fastembed_cache/`. It is the CLI's default cache directory when run outside the repo-root `data/raw/` path.
- **S1 (server):**
  - Build the extractor with `OpenRouterConfig::from_env()`. It reads `OPENROUTER_API_KEY`, `SIAGA_LLM_MODEL`, `SIAGA_LLM_FALLBACK_MODELS`, `SIAGA_LLM_BASE_URL`, `SIAGA_LLM_PER_DAY`, `SIAGA_LLM_PER_RUN`, `SIAGA_LLM_PER_MINUTE`, `SIAGA_LLM_CONCURRENT` and `SIAGA_LLM_REFERER`. Please add them to `backend/.env.example`.
  - Ready-made pieces: `siaga_core::receipt::{receipt, audit_draw}`, `siaga_core::stats::MissMonitor` (guarantee panel), `siaga_core::privacy::mask_phones` and `FastEmbedder::start(cache_dir, max_batch)` with `SIAGA_EMBED_CACHE`.
  - Call `forget_run` when a run expires.
- **S3 (ML):**
  - Embed with `siaga-cli embed --input messages.jsonl` (`{"id","text"}` per line). It outputs NDJSON `{"id","embedding"}`, already L2-normalised.
  - Write golden files to `data/parity/<model_id>.json`, with the model at `data/models/<model_id>.json` and `model_version` equal to the model's `version`, and include `embedding_head`.
- **Owner (Render):**
  - Set `OPENROUTER_API_KEY`, `SIAGA_LLM_MODEL` (a current `:free` model that supports structured outputs) and optionally `SIAGA_LLM_FALLBACK_MODELS`. Without a model id the LLM stays off (`breaker`/`auth`).
  - Set `SIAGA_LLM_PER_DAY=1000` if the $10 credit is bought.
  - Once the key exists, someone with access to openrouter.ai should check the request against the docs.
- **Credits (S7):** GeoNames `cities15000`, CC BY 4.0, https://www.geonames.org/, for `CREDITS.md`.

### Decisions

- **Trait signatures unchanged.** Every signature in `siaga-core` keeps its bootstrap form. Additions only:
  - New pub items: `gate::gate_value`, the `receipt` and `privacy` modules, `stats::{certify_threshold, MissMonitor}` and the `MINILM_*` constants.
  - A `fastembed` cargo feature, on by default.
- **`OpenRouterConfig` changed shape.** It gained fields: `fallback_models`, `timeout`, `referer`, `title`, `breaker` and `backoff`. The old literal form no longer compiles, so build it with `OpenRouterConfig::new(model, key)` or `from_env()`. `Limits` now has a `Default` (15/min, 4 concurrent, 20 per run, 50 per day, 2 retries).
- **OpenRouter parameter names unverified.** The docs were unreachable from this container. The client follows the PRD:
  - Endpoint `POST {base}/chat/completions`, with `Authorization: Bearer`, `HTTP-Referer` and `X-Title`.
  - Body fields `response_format: {type: "json_schema", json_schema: {name, strict: true, schema}}`, fallback `{type: "json_object"}`, `provider.require_parameters: true` and `max_tokens`.
  - The daily-quota 429 is recognised by "free-models-per-day" (or "per-day"/"daily") in the body.
- **How breaker and quota count:**
  - Each HTTP request, the repair included, takes the daily and per-run quota.
  - Breaker failures are 5xx, timeouts, upstream 429s and answers still invalid after the repair.
  - A 400 or a strict-mode rejection is neutral.
  - The per-minute limiter waits instead of failing.
- **Rate limiter written in-house** (sliding window behind a `Clock` trait), not `governor`, so the breaker, limiter and quota tests run with a manual clock instead of real waits.
- **Promotion field.** The LLM answer carries an `emergency` boolean that drives promotion. The `Extraction` contract has no such field, so it only exists inside the LLM crate.
- **`people` is a plain integer.** Values outside 0–100,000 become `null`, as the PRD's schema note suggests.
- **No certified threshold means read everything.** If `decide` is ever called with no active threshold, it returns g = 1 and passed, so every message goes to a human. `thresholds()` already returns `None` for such an alpha.
- **Embedder settings.** Truncation at 256 tokens (the sentence-transformers setting for this model). Tokenizers use `fancy-regex`, not oniguruma, so no C build. Native TLS so the model download honours the system CA store.
- **Dependency versions sit in each crate's `Cargo.toml`**, not in the workspace `[workspace.dependencies]`, to avoid conflicts in `backend/Cargo.toml` with S1. Cargo.lock changes are mine for statrs, fastembed/ort, regex, sha2 and reqwest 0.12.
- **Geocoder and clustering:**
  - The best match is the longest name, then the largest population. A stoplist keeps common English words out of the index. The returned name is always the GeoNames primary name.
  - An incident's center is the running mean of its member places (wrong across the antimeridian, fine at city scale).
  - A message joins an incident when its time is within `window_s` of the incident's span.

### Follow-up after integration (Dec 4)

`s2-core` was merged into `main` through the integration pull request #2. S3 checked parity on the 2,000-message golden file: probabilities within 1.4e-6, inside the 1e-5 tolerance. This follow-up checks clustering on the real replay corpora.

#### Done

- **`siaga-cli incidents`.** Runs the server's clustering path offline on a replay corpus: score with the event's model, keep messages above the line at alpha, geocode their masked text inside the event's box, then cluster in event-time order over a grid of settings. It writes NDJSON: the gate and geocoder funnel, one summary per setting (incidents, singletons, largest, repeats, place agreement, read ratio), and, with `--pairs`, message pairs per similarity band to read.
- **Geocoder false positives fixed.** The first sweep showed whole events resolved to the wrong place:
  - **Storm names:** "Florence" went to Florence, SC (1,614 of 1,889 geocoded messages for Hurricane Florence), and "Hurricane Matthews" to Matthews, NC.
  - **Region names:** "Florida" went to a town in Cuba (844 for Irma). "Puerto Rico" is an alternate name of San Juan (1,589 for Maria), and "Maryland" one of Maryland City (172). "Mexico" pointed to Mexico City.
  - **A person:** "Pinarayi" is the Chief Minister of Kerala (58).
  - **Fixes:** countries, states and provinces are never indexed, nor are the HumAID storm names and that one person's name, and a name right after a storm word ("Hurricane", "Tropical Storm", …) is skipped. Afterwards the top places are the expected ones: Wilmington, Charlotte and New Bern for Florence; Miami, Tampa and Key West for Irma; Ellicott City for Maryland.
- **Incident span cap.** `ClusterConfig` has a new field, `max_span_s`. A steady stream of reports from one city (Houston) never leaves the window, so it chained into one incident of 555 messages. The cap starts a new incident after 12 hours.
- **Defaults chosen from data.** Sweep over the 19 corpora at alpha 5% (6,064 geocoded queue messages):

| Setting (radius, window, max span) | Incidents | Read ratio | Largest | Members at the incident's place |
|---|---|---|---|---|
| 10 km, 6 h, 6 h | 1,860 | 30.7% | 268 | 98.4% |
| **10 km, 6 h, 12 h (default)** | **1,635** | **27.0%** | **297** | **98.4%** |
| 10 km, 6 h, no cap | 1,504 | 24.8% | 555 | 98.4% |
| 25 km, 6 h, 12 h | 1,402 | 23.1% | 300 | 92.5% |

The duplicate similarity stays at 0.9: pairs at or above 0.9 read as the same report (rewordings of one news item), and pairs below 0.85 as different reports.

Checks: `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` and `cargo test --workspace --locked` all pass. The full-GeoNames geocoder test passes.

#### Not done

- **Geocoding stays at city level** (`cities15000`), so the radius matters little. Neighbourhoods, roads and villages below 15,000 people (Rockport, TX) are not found.
- **Not covered by the lists:** a storm name typed alone ("#Florence") and region names outside the list still resolve to towns.

#### Decisions

- **`ClusterConfig` has a new field, `max_span_s`.** The server uses `ClusterConfig::default()`, so it needs no change; a struct literal needs the new field.
- **Exclusion lists are data-driven and documented in `geocoder.rs`.** A real report from Florence, SC is now missed. That is the price of not filing the whole storm under one town.

## S3: ML training and evaluation

Branch `s3-ml`. Dec 4, 2026 (WIB).

### Done

- **Data.** HumAID per event (`QCRI/HumAID-events`, revision `2e7ea23332006f075068b90d401b178d847b447a`,
  CC BY-NC-SA 4.0): 19 events, 76,484 labeled tweets, downloaded into `data/raw/humaid/` (not
  committed). `data/events.json` (catalog, lockbox flagged) and `data/stats/<event>.json` (per-hour
  counts from tweet-id timestamps, P0 times) are generated by `siaga-eval stats`.
- **Pre-registration.** `eval/PREREGISTRATION.md`, committed in **`42776ee`** and pushed before any
  model was trained or scored. Lockbox drawn with seed 20261204: `midwestern_us_floods_2019`.
- **Pipeline** (`ml/src/siaga_ml/`, entry point `uv run siaga-eval`, `make eval`): fastembed
  MiniLM embeddings (the server's ONNX model), logistic regression exported with its scaler,
  Clopper-Pearson fixed-sequence thresholds at delta/2 per score with reasons for uncertifiable
  alphas, in-distribution and leave-one-event-out protocols, B1 keyword and B3 threshold-0.5
  baselines, a B2 LLM-only runner tested against a mock, golden parity scores, hero sample, replay
  corpora, a tau recomputation check (`siaga-eval check`) and the README table generator.
- **First results** (commit `4e0b2e7`, all files generated at `42776ee` from a clean tree):
  `eval/results/{in_distribution,loeo,loeo_details,baselines_status}.json`, `README_TABLES.md`
  (generated, paste or include it in the README), `data/models/` and `data/calibration/` for
  `final` and 18 `loeo-<event>` models, `data/calibration-scores/`, `data/parity/final.json`
  (2,000 messages, tolerance 1e-5, for S2), `data/replay/<event>.json` for all 19 events,
  `frontend/public/data/hero-sample.json` (400 Hurricane Harvey messages, `loeo-hurricane_harvey_2017`,
  alpha 5%). In-distribution, test FNR on P0 stays below alpha at every alpha (2%: 0.1%, 5%: 1.8%,
  10%: 3.1%); see the tables for intervals, read shares and leave-one-event-out violations.
- **Lockbox opened once** with `siaga-eval lockbox --confirm` at protocol commit **`4e0b2e7`**,
  result committed in **`4e23ff3`** (`eval/results/lockbox.json`).
- **Checks:** `uv run pytest` (44 tests), `ruff check`, `ruff format --check`,
  `uv run contracts/tools/validate.py --production` (135 files, 0 problems), `siaga-eval check`.
- **Parity checked against S2** (`s2-core` 5e9549b, `siaga-cli embed`, release build): on the 2,000
  golden texts the Rust embeddings differ from `embedding_head` by at most 4.5e-8, and the
  probabilities recomputed from them by at most 1.4e-6 (s0 2.8e-7), inside the 1e-5 tolerance.

### Not done

- **B2 (LLM only) and B4 with LLM promotion:** not run, no OpenRouter key and openrouter.ai blocked
  here. Recorded as not run with the reason; no number is made up.
- **Ablations** (delta 10%, BGE-small): planned "if time allows" in the pre-registration, not run.
- **LLM extraction evaluation** (location labels from IDRISI or HUMAID-NER): not started.
- **Size.** Replay corpora (19 MB) and calibration scores (13 MB) are committed as one-line JSON. If
  that is too heavy, the calibration scores could keep only `final` and the replay only the demo
  events; S1/S7 decide.

### Requests

- **OpenRouter key for B2 (owner).** Set `OPENROUTER_API_KEY` and `SIAGA_B2_MODEL` (a free model id
  that supports structured outputs) on a machine that can reach openrouter.ai, then run
  `cd ml && uv run siaga-eval b2 && uv run siaga-eval tables`. Until then B2 (and B4 with LLM
  promotion) are reported as not run, with the reason, in `eval/results/baselines_status.json`.

- **Rust parity (S2).** Score with the model file's scaler: z = (x - mean) / scale on the
  L2-normalised float32 embedding, logits = coef . z + intercept, softmax in float64.
  `data/parity/final.json` holds the masked text, `embedding_head` and probabilities.
- **CI (S6/S7).** Add `cd ml && uv run siaga-eval check` to the ML workflow: it recomputes every tau
  from `data/calibration-scores/` and fails on any difference.

### Decisions

- **Phones masked at load.** Every text is passed through `mask_phones` when HumAID is loaded, so
  training, evaluation and every committed file see the text the server embeds.
- **Hyperparameters fixed, not tuned:** standard scaler, C = 1.0, lbfgs, no class weights.
- **B3** reads a message when s0 >= 0.5 (s1 <= s0, so s1 >= 0.5 implies it).
- **No certified score at an alpha:** the gate sends everything to people (safe fallback); counted
  in `eval/results/loeo_details.json`.
- **Bounding boxes** in `data/events.json` are hand-set approximate boxes around the affected areas,
  for geocoding limits only.
- **Calibration scores are committed** (`data/calibration-scores/`, provenance schema only) so CI can
  recompute every tau exactly.
- **Xet disabled** for Hugging Face downloads (`HF_HUB_DISABLE_XET=1`): the Xet CAS host is refused
  by the proxy, plain HTTPS works.
- **Scan ties.** tau is the (k*+1)-th smallest guarded score; a message scoring exactly tau passes.
- **Hero sample:** Hurricane Harvey at alpha 5%, a seeded uniform sample of 400 messages (no
  oversampling of P0), with leave-one-event-out scores.
- **B2 and B4-with-LLM have no row in `loeo.json`**, because the schema has no "not run" state; their
  status and reason are in `eval/results/baselines_status.json`, and the tables print "not run".

## S4: operations console

Dec 4, 2026. Branch `s4-console`, from the bootstrap commit a593e8f.

### Done

- **Run sources behind one interface** (`frontend/src/console/data/`). `source.ts` defines `RunSource`; three implementations feed the same pure reducer (`store.ts`), batched once per animation frame (`use-run.ts`):
  - `live-source.ts`: `EventSource` on `GET /v1/runs/{id}/stream` (the browser resends `Last-Event-ID` on reconnect) and the REST controls, with an `Idempotency-Key` per dispatcher action.
  - `recording-source.ts` in `recorded` mode: plays `public/data/recorded-run.ndjson` with its original timing; every card is relabelled `fallback`, and actions, the dial and the LLM switch are off with the reason shown.
  - the same player in `mock` mode (`mock.ts`, `?source=mock`, dev and e2e builds only): `contracts/fixtures/sse/mock-run.ndjson`, plus the server's side of the dial, actions and "simulate LLM down", computed from the calibration entries of the fixture's alpha options. The UI itself never computes the gate.
- **Console at `/console`**: three columns from 1024 px (queue 400 px, map, controls 340 px), controls stacked over the map from 768 px, tabs (Queue, Map, Controls) below.
  - Queue: urgent cards above the τ line in display order, the folded summary with counts per class and "Search the summary" (server search when live, the client's cache otherwise), audit samples in cyan below. Every card carries its origin label, class chip, LLM urgency chip, the LLM badge when promoted, g and the event time; "Receipt" opens the decision receipt.
  - Card actions: Acknowledge, Assign (SAR, Medical, Logistics, labelled demo roles), Wrong class (10 HumAID classes, saved as an audit label). Shortcuts `j`/`k`/`a`/`t`/`x` only while the queue has focus, never in a text field. The order holds still while an action menu is open.
  - Map: MapLibre with OpenFreeMap's dark style (no key, OpenStreetMap attribution), red count markers while an incident has unactioned urgent cards and grey rings once all are actioned, the selected incident with "Show in queue", and a plain incident list that also stands in when WebGL is missing. MapLibre loads in its own chunk.
  - Controls: replay (status, progress, pause/resume, stop, speed 1× to 600×), the α dial, both guarantees (α, δ, n, k, τ, calibration upper bound, running misses, running FNR and its bounds, label source, alarm), load metrics (messages per second, decided, read share, promoted, audited, combined FNR upper bound), the LLM badge with "Simulate LLM down", and the collapsed "Try a message" box with its privacy warning.
  - Failure states: "Waking the demo server" (`/healthz` every 5 s for up to 90 s), the 429 countdown from `Retry-After`, "The demo server is not answering", "Watch a recorded run" in each, "No recorded run", and the "Reconnecting" banner.
  - Accessibility and motion: new urgent cards announced in a batched polite live region; the alarm announced once with `role="alert"`; the dial a radiogroup with arrow keys and focusable, explained locked stops; motion only from the console table (card enter 240 ms with layout shift, α re-sort 360 ms, marker 60→100% in 200 ms, counts at most 4 Hz, LLM badge cross-fade 160 ms, banner 220 ms, alarm flash once); nothing loops; reduced motion or the global "Pause motion" shows final states.
- **Shared components for the landing** (`frontend/src/shared/`). Props are meant to stay stable:

  | Export | Path | Props |
  | --- | --- | --- |
  | `AlphaDial`, `AlphaDialOption` | `components/AlphaDial.tsx` | `options: {alpha, selectable, reason}[]`, `value`, `onChange(alpha)`, `label?`, `disabledReason?`, `className?` |
  | `ThresholdLine` | `components/ThresholdLine.tsx` | `label`, `description?`, `className?`, `viewTransition?` (sets `view-transition-name: threshold`) |
  | `OriginLabel` | `components/OriginLabel.tsx` | `origin`, `recorded?`, `className?` |
  | `CountingNumber` | `components/CountingNumber.tsx` | `value`, `format?`, `durationMs?`, `className?` |
  | `Button`, `buttonVariants` | `ui/button.tsx` | `variant: primary \| secondary \| ghost`, `size: default \| sm \| icon`, `inert?` (aria-disabled, stays focusable), plus button props |
  | `useThrottledValue`, `useMediaQuery`, `useLatest` | `hooks/` | |
  | `CLASS_LABEL`, `HUMAID_CLASSES`, `P0_CLASSES`, `isP0Class`, `formatAlpha`, `formatPercent`, `originText` | `lib/labels.ts` | |

- **App shell**: `pnpm build:e2e` (mock run included, `dist-e2e/`, never deployed) and `pnpm e2e`; `playwright.config.ts`, `tsconfig.e2e.json`; the router test wraps the motion provider. The production build still leaves every fixture out.
- **For S5 (requests in `docs/build-log/s5.md`)**: `index.html` now preloads the hashed Barlow Condensed 600 latin woff2 and carries Open Graph and Twitter card tags (`build/html-meta.ts`); S5's image is copied to `frontend/public/og.png`. The queue's τ line already has `view-transition-name: threshold`, and `/console?event=<id>` preselects the event and waits for "Start replay".
- **Tests**:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | 78 tests pass (30 new: reducer against the server's own counts in the fixture, the recorded/mock player with fake timers, formatting, labels, the dial, the queue's shortcuts) |
  | `pnpm exec playwright test` | 42 pass: 7 tests × 375, 768 and 1440 px × with and without reduced motion. A mock replay end to end (setup, queue, shortcuts, wrong class, summary search, map and attribution, both guarantees, the dial, LLM down, Try a message, run end), pause/resume with an alpha change, the live region, the waking screen into a recorded run, no recording, the 429 countdown, and a dropped stream that resumes with `Last-Event-ID` against a small real SSE server |
  | axe (`@axe-core/playwright`, WCAG 2.0 to 2.2 A and AA) | no serious or critical issue on setup, queue, map, controls, waking, busy and recorded-run views, at every width and motion setting |
  | `pnpm build` | passes; main chunk 102.5 kB gzip (landing unchanged), console 87 kB gzip, MapLibre chunk 300 kB gzip |
  | `pnpm check:contract`, `pnpm typecheck`, `pnpm lint` | pass (lint: 4 warnings, see Not done) |

### Not done

- **Not run against the real server.** The live source follows `openapi.yaml` and `asyncapi.yaml` and is tested with stubbed routes and a fake SSE server; it needs one pass against S1's server at integration.
- **No recorded run yet.** `frontend/public/data/recorded-run.ndjson` comes from a real run of the final build (Dec 6); until then "Watch a recorded run" says none is published.
- **Promotion of an unseen message.** When the LLM promotes a message this client never received (it connected mid-run), the card appears with the next `queue.snapshot`; the console does not fetch `GET /v1/messages/{id}` for it.
- **Merge into incident** (Could) is not built.
- **Progress bar in the mock** stays near 0 until the end: the fixture sends `run.state` only three times. The live server is expected to send progress as it changes.
- **Lint warnings**: three `set-state-in-effect` (pending alpha, map ready flag, alarm announcement) and `only-export-components` for `buttonVariants`; harmless, left as they are.
- **Lighthouse on `/console`** not run (the spec's Lighthouse targets are for the landing page).

### Requests

- **S6 (CI)**: add a job that runs `pnpm e2e` in `frontend/`. On CI there is no `/opt/pw-browsers`, so install the browser first: `pnpm exec playwright install --with-deps chromium`. The config uses `PW_CHROMIUM_PATH` or `/opt/pw-browsers/chromium` when present, Playwright's own download otherwise.
- **S6 (deploy)**: the Static Site's CSP must allow `https://tiles.openfreemap.org` in `connect-src` (style, tiles, glyphs, sprites) and the API origin for `EventSource`; MapLibre's worker is a same-origin file (`worker-src 'self'`). Keep the `/*` → `/index.html` rewrite for `/console?event=<id>`.
- **S1 (server)**: send `run.state` while a replay plays (the progress bar reads it), a `retry:` line, and the 15 s keep-alive. The client orders cards above the line by g, with an LLM urgency of "high" sorting as if g were at least 1 ("can only move up"); please order `queue.snapshot` the same way, or tell S4 to drop that rule.
- **S7 / owner**: record `frontend/public/data/recorded-run.ndjson` from one run of the final build (header `"fixture": false`); a production build refuses a recording marked as fixture.
- **S6 / owner (deploy)**: set `VITE_SITE_URL` to the Static Site's origin at build time, so the Open Graph image URL is absolute.
- **S7 (one α dial)**: there are two dials, `frontend/src/shared/components/AlphaDial.tsx` (console; options `{alpha, selectable, reason}`, `disabledReason`) and S5's `frontend/src/landing/components/AlphaDial.tsx` (options `{alpha, certifiable, reason}`, a sliding marker). Both are radiogroups with focusable, explained locked stops. S4 cannot edit `landing/`; at integration either point the landing at the shared one (map `certifiable` to `selectable`) or move S5's into `shared/` and give it `disabledReason`. The console's props stay as listed above.
- **CREDITS.md owner (S0/S7)**: add OpenFreeMap (basemap and tile hosting), OpenMapTiles (schema, CC BY 4.0 / BSD) and OpenStreetMap contributors (ODbL), and `@axe-core/playwright` (MPL-2.0, tests only).

### Decisions

- **Basemap: OpenFreeMap "dark"** (`https://tiles.openfreemap.org/styles/dark`): no API key, account or request limit, built from OpenStreetMap, attribution shown and set as the control's custom attribution so it appears even before the style loads. Tests stub the host with an empty style.
- **UI strings in English**, as the spec's quoted labels are ("Waking the demo server", "Search the summary", "Watch a recorded run"); "Putar ulang" is "Start replay".
- **Motion durations (DESIGN.md open point)**: a new card enters in 240 ms as the console table says, and an α re-sort uses `--dur-emph` (360 ms). Promoted cards keep the ink-dim edge (red means "passed the gate").
- **The queue holds still while an action menu is open**; cards that arrive meanwhile wait and are counted. Without it a card moves under the pointer during a fast replay.
- **Actions wait for the server**: a card shows "Sending…" until `action.applied` arrives on the stream, so every client sees the same state.
- **Above-line paging**: 40 cards at a time ("Show more"), so a long run keeps the DOM and the layout animation small.
- **The mock plays the server** for the dial, actions and the LLM switch, so the e2e test exercises them; after a manual α change it shows no running FNR, since the fixture's running numbers belong to α = 5%.
- **Recorded run**: the viewer owns play and pause, so a recorded `paused` event is skipped; the recorded α is the only dial stop.
- **A fresh `EventSource`** (after the browser gave up) forgets the last id and takes the server's new snapshot.
- **"Guarantee holds"** while no alarm; the alarm fires only when the running FNR's lower bound exceeds α, as the PRD's alarm rule says, with the upper bound shown as uncertainty.
- **"Pause motion"** (saved by the landing nav) also turns the console's state-change motion off.

## S5: animated landing page

Dec 4, 2026. Branch `s5-landing`, all work under `frontend/src/landing/` and `frontend/lighthouse/`.

### Done

- **All nine landing sections and the footer**, from the UI spec's "Landing page per bagian":
  1. Hero: title, guarantee sentence, "Open live console" (links to `/console?event=<hero event>` with a view transition), demo video slot, `/healthz` status pill that also wakes the API, and a Canvas 2D flow of the hero sample's real posts (height = gate score g on a log scale, colour = dataset label, column "Read by people", fading summary, ringed missed P0 posts, counters at most 4 Hz, local Pause, thin line from the pointer to the nearest post with its text and score). One `requestAnimationFrame` loop, DPR ≤ 2, stops off screen, in hidden tabs, on hover and on pause. Reduced motion shows the settled frame with the final numbers; screen readers get the same numbers as text.
  2. Problem: labeled tweets per hour (peak chart rebuilt from its technique: line draws to the peak, peak dot, counting peak value, P0 bars, event dropdown, "View as table"), GlyphBackground from Animate UI with one red ring per real P0 post (`p0_t`) at the event's own pace, and a moving strip of real posts.
  3. How it works: the page's only pinned section (sticky, from 768 px, Aceternity sticky-scroll-reveal rewritten); one SVG stays mounted and its dots move between steps; τ drops into place in the calibration step; audit sample in cyan; LLM lifts only upward. Below 768 px and for reduced motion the four visuals follow their steps, still.
  4. Guarantee: s₀ / s₁ choice, butterfly histogram of calibration scores with τ, alpha dial (radiogroup, arrow keys, uncertifiable alphas stay focusable and say why), τ, read share, upper bound vs α, k of n, all counting to new values.
  5. Evidence: leave-one-event-out dot-and-whisker chart with 95% CIs for keyword, LLM-only, threshold 0.5, Siaga and Siaga + LLM, α reference line, events under α, read share; load test cards with machine specs.
  6. Protocol timeline (Aceternity timeline rewritten, fill line by `scaleY`), entries and dates only from the files.
  7. Fail-safe: switch between LLM on and breaker open, numbers from `loeo.json`; reduced motion shows both states.
  8. Console preview (Aceternity container-scroll rewritten) with a capture script; shows a framed note until the screenshot exists.
  9. Architecture SVG with packets on `stroke-dashoffset`, an ordered list below 768 px.
  Footer: halftone "siaga" wordmark in signal yellow that moves away from the pointer (no loop of its own), real links, HumAID CC BY-NC-SA 4.0 attribution, "Built Dec 1–7, 2026", "Research demo, not an emergency service".
- **Global "Pause motion"** in the nav (shared provider, `localStorage`); it stops the hero, glyph background, strip and packets. Lenis on the landing only, loaded on demand, off for reduced motion. View Transitions to `/console` through React Router's `viewTransition`; the hero's τ line carries `view-transition-name: threshold`.
- **Data rule.** Every number is read at build time from committed files via `import.meta.glob` (`eval/results/loeo.json`, `data/calibration/*.json`, `data/stats/*.json`, `loadtest/results/*.json`, `data/events.json`) or fetched from `frontend/public/data/hero-sample.json`. A missing file shows "appears here once <file> is committed", never a number. Fixtures are used only behind `import.meta.env.DEV`. Every chart has a source label (file, commit, link to GitHub) and numbers carry the same as hover text.
- **Bundle.** Initial JS 119.9 KB gzip (target ≤ 180 KB). Sections, GSAP, motion's features and the glyph background are one lazy chunk (128 KB gzip), loaded on the first scroll, key press or touch.
- **Lighthouse** (`frontend/lighthouse/`, see its README): mobile 98 / a11y 100 / LCP 2.0 s / CLS 0.039 / TBT 30 ms; desktop 100 / 100 / 0.5 s / 0.002 / 0 ms.
- **Screenshots** at 375, 768 and 1440 px, with and without reduced motion: `frontend/lighthouse/screenshots/`.
- **Open Graph image** `frontend/src/landing/og/og-image.png` (1200×630) from `og.html`, re-rendered by `node src/landing/scripts/render-og.mjs`.
- **Tests** (21 in `src/landing/`): hero flow maths against the fixture, provenance paths, formatting, the dial's keyboard model, the page in normal and reduced motion, the global pause.

Checks run before pushing: `pnpm check:contract`, `pnpm lint`, `pnpm typecheck`, `pnpm test` (69 pass), `pnpm build` (passes with no fixture data in `dist/`), `uv run contracts/tools/validate.py --production` (0 problems).

### Not done

- **Real data.** S3's result files are not on this branch; the landing shows "pending" notes in production until they land. Lighthouse and screenshots were taken with the fixtures copied into the real paths temporarily (not committed). Re-run both after S3 merges.
- **Console screenshot** for section 8: needs the integrated console. Run `pnpm build && pnpm preview`, then `node src/landing/scripts/capture-console.mjs`, then rebuild.
- **`world-map`** (optional, first item on the cut list): not built.
- **Real-GPU fps check** of the hero canvas (≥ 50 fps on the team's laptop): measured here only in headless Chromium, where the hero alone produces no long tasks.

### Requests

- **S4 (`index.html`):** preload the Barlow Condensed 600 latin woff2 (`<link rel="preload" as="font" type="font/woff2" crossorigin>`) to remove the remaining font-swap shift; add Open Graph and Twitter meta tags pointing to an absolute URL of `og-image.png` (copy it to `public/og.png`).
- **S4 (console):** give the queue divider `view-transition-name: threshold` so the hero line morphs into it; read `?event=` to prepare that replay. The landing's alpha dial is `src/landing/components/AlphaDial.tsx`; the spec wants one dial for both screens, so S4/S7 may move it (or the console's) to `src/shared/`.
- **S4 (`src/app/router.test.tsx`):** consider wrapping the routes in `MotionPreferenceProvider` as `main.tsx` does. The landing now renders still without it, so the test passes either way.
- **S3:** `frontend/public/data/hero-sample.json` with about 400 posts, one `data/stats/<event>.json` per event, `data/calibration/<model>.json` matching the hero's `model_id`, `eval/results/loeo.json`.
- **S6:** `loadtest/results/*.json`; Lighthouse CI can write next to `landing-mobile.json` / `landing-desktop.json`.
- **S8 (`CREDITS.md`):** GlyphBackground, Animate UI, https://animate-ui.com/docs/components/backgrounds/glyph (MIT with Commons Clause, notice kept in `vendor/animate-ui/glyph.tsx`); Aceternity UI `infinite-moving-cards`, `sticky-scroll-reveal`, `timeline`, `container-scroll-animation` (https://ui.aceternity.com/licence, links in each vendor file); the peak chart, halftone wordmark and animated underline are rewrites from technique notes, no code copied; GSAP (Standard License), Lenis (MIT), motion (MIT).
- **Owner:** the YouTube URL of the demo video (set `LINKS.video` in `src/landing/links.ts`; until then the hero says "Demo video: published with the submission"), and team member names for the footer (it says "Team Siaga").

### Decisions

- **Sections load on intent, not on view.** Loading them as soon as the hero's bottom was near started the WebGL glyph background at once; with software WebGL (Lighthouse, laptops without GPU acceleration) each frame cost about 80 ms and TBT reached 20 s. Now the chunk loads on the first scroll, wheel, touch, key press or anchor link.
- **Glyph background changes:** DPR capped at 1.5, confined to the top 46 rem of section 2, and drawn once without a loop on a software renderer (SwiftShader, llvmpipe). Rings are spawned through a `controlRef` handle added to the vendored file; `paused` follows the global toggle.
- **Pin without GSAP.** The how-it-works pin is CSS `position: sticky` with an IntersectionObserver band; GSAP is used for the per-line SplitText section titles (lazy chunk, `useGSAP` with `scope`). motion and GSAP never animate the same element.
- **Hero underline is CSS**, a background-image line that draws once and wraps with the text, so the first chunk carries no animation library. The underlines inside the lazy chunk use the same component.
- **Histogram bars use square-root lengths** and score runs up a square-root axis, so the low-score bins where τ sits stay readable; the chart says so.
- **Audit and LLM marks in the how-it-works visual** illustrate the mechanism on real posts (every 33rd post below the line, the two below-line posts closest to it); they are not presented as results.
- **`useMotion()`** wraps the shared `useMotionPreference()` and returns a still preference outside the provider, so tests that mount the routes alone do not throw.
- **Registry components** live in `src/landing/vendor/` (shadcn CLI with `-p`); the CLI's stray `cn` npm dependency was not kept.

## S6: build, CI and deploy

Dec 4, 2026. Branch `s6-devops`, from the bootstrap commit a593e8f.

### Done

- **API image** (`backend/Dockerfile`, built from the root with `docker build -f backend/Dockerfile .`). Multi-stage: cargo-chef 0.1.78 on `rust:1.97.0-slim-trixie` caches the dependency layer (ort downloads ONNX Runtime there), `SQLX_OFFLINE=true` so the build needs no database, and the runtime is `debian:trixie-slim` (CA certificates and OpenSSL 3) as a non-root user. The embedding model `Qdrant/all-MiniLM-L6-v2-onnx` is baked in at a pinned revision (d1395466), every file checked against a SHA-256 written into the Dockerfile, in the Hugging Face hub layout fastembed reads, at `SIAGA_EMBED_CACHE=/opt/siaga/models` (`HF_HUB_OFFLINE=1`). Once `siaga-cli embed` exists, the build embeds a probe text from that cache with networking off. GeoNames `cities15000.txt` is downloaded into `/app/data/geonames/` (`SIAGA_GEONAMES_PATH`). The runtime stage fails if `ldd` finds a missing library or a shared ONNX Runtime. `data/` is copied to `/app/data` (`SIAGA_DATA_DIR`). `SIAGA_COMMIT` is a build argument, so `/healthz` reports the commit. `backend/Dockerfile.dockerignore` keeps the context to `backend/` and `data/`.
- **Image workflow** (`.github/workflows/image.yml`). Builds with Buildx and the GitHub Actions cache, starts the image next to a Postgres 16 service (fixture model mounted, since `data/models/` is empty), checks that `/healthz` answers `ok` with the built commit, then pushes `ghcr.io/lidxgoesgiri/siaga-server:sha-<12>` (plus `:latest` on main). On main a second job calls the Render deploy hook with the tested digest (`imgURL=...@sha256:...`); without the `RENDER_DEPLOY_HOOK_URL` secret it warns and passes.
- **Backend workflow.** Postgres 16 service and `DATABASE_URL` for S1's tests, `SQLX_OFFLINE=true` for builds, a cache of `data/raw/fastembed` (`SIAGA_EMBED_CACHE`, the parity test's model cache) and the ort binaries, the real-model test `cargo test -p siaga-core --test embed_model -- --ignored` once that test exists (S2), and a `sqlx` job that runs `cargo sqlx prepare --check` against the migrated database once `backend/.sqlx/` exists (sqlx-cli at the sqlx version in `Cargo.lock`).
- **Lighthouse CI** (`.github/workflows/lighthouse.yml`, configs in `.github/lighthouse/`). Mobile and desktop on the production build, median of 3 runs, asserting the UI spec targets: performance >= 0.8 mobile and >= 0.9 desktop, accessibility >= 0.95, LCP <= 2.5 s, CLS <= 0.1, TBT <= 200 ms. Reports are a workflow artifact (`frontend/lighthouse/ci/<profile>` inside the run). The current skeleton passes locally.
- **Regression workflow** (`.github/workflows/regression.yml`). `scripts/ci/check_parity.py` runs `siaga-cli score` on every golden file in `data/parity/` and fails when any `s0`, `s1` or class probability differs from Python's by more than the file's tolerance; `scripts/ci/check_tau.sh` runs ml's `siaga-tau-check` when calibration files exist. Both pass with a warning while their files are not committed. No FNR upper-bound check, as planned.
- **Smoke test** (`scripts/smoke-live.mjs`, `.github/workflows/smoke.yml`). Playwright in a fresh context with reduced motion: API `/healthz` ok (waits up to 3 minutes for a waking free instance, or up to 10 for the new commit after a deploy), landing HTTP 200 with content and no console errors, `/console?event=...` opens directly, and the landing's own `/healthz` request succeeds when it makes one. Runs after each successful image run on main, every 6 hours and by hand. Without the `SIAGA_WEB_URL` and `SIAGA_API_URL` repository variables it warns and passes.
- **Uptime** (`.github/workflows/uptime.yml`, `scripts/uptime-check.sh`). Every 5 minutes, limited to Dec 6 00:00 to Dec 14 00:00 WIB; pings `/healthz` and the landing, writes a JSON line (artifact) and a summary table, and fails the run when either is down. The workflow's run list is the uptime history.
- **Load tests** (`loadtest/`). `run.sh` creates a paused run, generates unique messages (`bodies.py`, so deduplication keeps them all), runs oha (`-Z` bodies, `-q` rate, latency correction) for `steady` (50/s, 5 min), `spike_10x` (500/s, 60 s) and `spike_10x_llm_off` (same, LLM `simulated_down`), measures decisions stored, queue depth and drain time when `DATABASE_URL` and `psql` are available, and `summarize.py` writes `loadtest/results/<scenario>.json` with the machine specs (CPU, vCPUs from the cgroup quota, RAM, OS). Render runs go to `render_<scenario>.json` and need the instance described by hand. `make load` runs all three.
- **render.yaml.** `siaga-api`: image-backed web service from GHCR, free plan, Singapore, health check `/healthz`, auto-deploy off (the image workflow deploys), secrets `DATABASE_URL`, `SIAGA_INGEST_TOKEN`, `OPENROUTER_API_KEY` as `sync: false`. `siaga-web`: static site built from the root with pnpm 10.28.0 and Node 24, publish `frontend/dist`, `VITE_API_BASE`, the `/*` to `/index.html` rewrite, a build filter, and headers (CSP with the API origin in `connect-src`, nosniff, referrer and permissions policies, immutable caching for `/assets/*`). Steps for the owner are in `.github/DEPLOY.md`.
- **ops workflow and Makefile.** `ops.yml` runs actionlint, shellcheck, ruff, a `render.yaml` parse, `node --check` on the smoke script and the tests of `loadtest/` and `scripts/`. New Makefile targets: `load`, `image`, `smoke`, `parity`, `tau`, `ops`.

Checks run here:

| Check | Result |
|---|---|
| `make ops` (pytest: load-test bodies and results against the contract schema, parity comparison) | 7 pass |
| actionlint 1.7.12, shellcheck 0.11.0, ruff check and format on `scripts/`, `loadtest/` | clean |
| Lighthouse CI 0.16.1, mobile profile, on the current `pnpm build` | all assertions pass |
| `scripts/smoke-live.mjs` against `dist/` served with the `render.yaml` CSP and a stub API | pass (the first run caught Vite's inlined `data:` fonts; `font-src` allows `data:` now) |
| `loadtest/run.sh` against a stub API, 3 s at 100/s | schema-valid result, not committed |
| `scripts/uptime-check.sh` up, down and outside-window cases | as expected |
| S2's `siaga-cli` (s2-core 5e9549b, built here) with the model cache laid out as in the image, proxy unreachable | embeds offline; `ldd` shows ONNX Runtime linked in and only `libssl.so.3` beyond glibc; `score` prints `{id, s0, s1, probs}` lines, the format `check_parity.py` reads |
| `image` workflow dispatched on `s6-devops` at 9d440c7 (GeoNames stage, runtime `ldd` check, offline probe step, which skips until siaga-cli embed is merged) | success |
| GitHub Actions on `s6-devops` at 64c427f (temporary push triggers) | `backend`, `image` (build, start against Postgres, `/healthz` with the commit, push to GHCR, about 6 min cold), `lighthouse` (mobile and desktop), `regression`, `ops`: all success. Deploy job skipped (not main) |

### Not done

- **Deploy.** Nothing is live: Render needs the owner's account. The Blueprint, the deploy hook call and the smoke and uptime workflows are ready; the steps are in `.github/DEPLOY.md` and under Requests. The cut-line criterion (both Render URLs live, healthz answers, the landing loads in incognito) is open until then.
- **render.yaml checked against Render's docs.** render.com was unreachable from this container, so the field names (`runtime: image`, `image.url`, `staticPublishPath`, `routes`, `headers`, `buildFilter`, `sync: false`) and the deploy hook's `imgURL` parameter are from memory of the Blueprint spec. Render validates the Blueprint when it is applied; fix any field it rejects there.
- **No load-test results.** The server cannot ingest yet; `loadtest/results/` stays empty until a real run against the integrated server (S7 or the owner, `make load`).
- **Parity and tau checks are wired but idle** until S3 commits `data/parity/*.json`, `data/models/*.json` and `data/calibration/*.json` and S2 implements `siaga-cli score`.
- **Docker build not run locally** (no Docker daemon here); it is verified only in GitHub Actions.
- **Lighthouse results are not committed**: CI keeps them as artifacts; S5 commits its local runs to `frontend/lighthouse/`.

### Requests

- **Owner, Render** (`.github/DEPLOY.md`): apply the Blueprint from `main` and enter `DATABASE_URL`, `SIAGA_INGEST_TOKEN` (long random value) and `OPENROUTER_API_KEY` (may stay empty for now). If the service URLs differ from `siaga-api.onrender.com` and `siaga-web.onrender.com`, update `VITE_API_BASE`, `SIAGA_ALLOWED_ORIGIN` and the CSP `connect-src` in `render.yaml`.
- **Owner, GitHub.** Secret `RENDER_DEPLOY_HOOK_URL` (the deploy hook of `siaga-api`). Repository variables `SIAGA_API_URL` and `SIAGA_WEB_URL`. After the first image push on main, make the `siaga-server` GHCR package public (or add a registry credential in Render, see `.github/DEPLOY.md`).
- **Owner, backup monitor.** GitHub can delay scheduled runs; an external monitor (UptimeRobot or similar) on `/healthz` every 5 minutes from Dec 6 to 13 covers the gaps.
- **S1, server configuration.** The image sets `PORT`, `SIAGA_COMMIT`, `SIAGA_DATA_DIR=/app/data`, `SIAGA_EMBED_CACHE=/opt/siaga/models`, `SIAGA_GEONAMES_PATH=/app/data/geonames/cities15000.txt` (S2's suggested name; tell S7 if the server reads another) and `HF_HUB_OFFLINE=1`. Set `SIAGA_MODEL_PATH` and `SIAGA_CALIBRATION_PATH` defaults relative to `SIAGA_DATA_DIR` (or tell S7 the file names, to add them to `render.yaml`). Keep `/healthz` answering without the database, and `commit` equal to `SIAGA_COMMIT`: CI checks both. The image smoke test passes `DATABASE_URL` and mounts the fixture model at `/fixtures/data/`.
- **S1, load tests.** `run.sh` counts with `select count(*) from jobs where status in ('queued', 'running')` and `decisions d join messages m on m.id = d.message_id where m.run_id = ':run_id'`. If the migrations name these differently, change the two defaults in `loadtest/run.sh` (or pass `LOADTEST_QUEUE_SQL` and `LOADTEST_DECISIONS_SQL`).
- **S2.** Done on S6's side: build TLS libraries, `ldd` check, the model under `SIAGA_EMBED_CACHE`, GeoNames, the `data/raw/fastembed` CI cache and the real-model test. The image test after the merge shows whether the server starts with them.
- **S7, `.gitignore`.** Add `.fastembed_cache/` (siaga-cli's default cache directory), as S2 asked; the root `.gitignore` is not in S6's folders.
- **S3, tau check.** Add a `siaga-tau-check` entry point in `ml/pyproject.toml` that recomputes tau from the committed calibration scores and exits non-zero on any difference from `data/calibration/*.json`. Until it exists, committing a calibration file turns the `regression` workflow red on purpose.
- **S4 and S5, CSP.** `render.yaml` allows scripts, styles, fonts and images from the site itself (plus inline styles and `data:` fonts and images), `connect-src` to the API, `blob:` workers for MapLibre and `frame-src https://www.youtube-nocookie.com`. Map tiles or glyphs from another host, or a different video host, need an entry there: tell S7.
- **S7, merge.** Point the README's deploy notes at `.github/DEPLOY.md`. After the merge to main, the first `image` run pushes `:latest`; check it went green, then the owner's Render steps follow.

### Decisions

- **Dockerfile name and context.** `backend/Dockerfile` with a per-Dockerfile ignore file (`backend/Dockerfile.dockerignore`) instead of a root `.dockerignore`, so every file stays in S6's folders.
- **Model files checked, not downloaded by the CLI.** S2 suggested running `siaga-cli embed` in the build to fetch the model; the Dockerfile downloads the pinned, checksummed files itself and then runs `siaga-cli embed` offline, which tests the same loading path and keeps the build reproducible.
- **Model in the image, pinned.** Revision d13954661f83248295ba75c1ed411eef3b7b936e of `Qdrant/all-MiniLM-L6-v2-onnx`, the repository fastembed uses for `AllMiniLML6V2`; checksums come from the Hugging Face API (LFS) and from downloading the small files once.
- **API only in the image.** The landing and console are the static site, as the UI spec decides; the image does not carry `frontend/dist`.
- **Deploy by digest.** `autoDeploy: false` and the deploy hook with the digest the workflow tested, so Render never runs an image CI did not start.
- **Checks that wait for files pass with a warning** (parity, tau, sqlx, smoke without URLs, deploy without the hook), so `main` stays green before the inputs exist. Once the files exist, the checks are strict.
- **Uptime history in GitHub Actions** (run list, summaries, JSON-line artifacts kept 30 days) rather than commits from CI, which would add hundreds of commits to `main`.
- **Load-test messages are synthetic** templated reports, each unique; text length varies because the gate's cost depends on it.
- **Free plan in `render.yaml`.** Starter needs a card (open decision in the PRD); switching is `plan: starter` on `siaga-api`.
- **Lighthouse thresholds are errors**, per the UI spec, on the median of three runs.
- **Temporary triggers.** While testing, five workflows also ran on pushes to `s6-devops`; removed again in the last commit, so the workflows run on `main` and pull requests only. The GHCR package `siaga-server` now exists with an `sha-` tag from that test run.

## S7: integration

Dec 4, 2026. Branch `integrate`, from the bootstrap commit a593e8f. Pull request #2 (`integrate` into `main`) was merged by the owner at 1b67cb2 with all checks green; the commits after it (basemap credit, console screenshot, refreshed landing screenshots and Lighthouse, this log) are in pull request #3, after merging `main` back into `integrate`.

### Merges

| Order | Branch | Head | Conflicts and resolution | Checks after the merge |
|---|---|---|---|---|
| 1 | `s2-core` | 5e9549b | none | backend fmt, clippy, tests: pass |
| 2 | `s1-server` | e0ca1a5 | `backend/Cargo.lock`: took `s2-core`'s side and let `cargo check` add S1's packages; `--locked` passes. `main.rs` built `OpenRouterConfig` as a struct literal, which S2 changed: the merge builds it with `OpenRouterConfig::from_env()` (S2's documented way). | backend with Postgres 16: fmt, clippy, all tests including the 17 database tests |
| 3 | `s6-devops` | 69ca83e | none | backend tests, `make ops` (7), contracts `--production` |
| 4 | `s4-console` | bdcdc7d | none | frontend: check:contract, lint, typecheck, 78 tests, build |
| 5 | `s5-landing` | 168e371 | none in git; one test broke across folders (below) | frontend: 99 tests after the fix, build, e2e 42 |
| 6 | `s3-ml` | be47f36 | none (merged last, after the orchestrator's go-ahead) | backend tests including the parity test on `data/parity/final.json` (2,000 texts, real embedder); `siaga-eval check`; ml ruff and 44 tests; contracts `--production` (136 files); frontend tests and production build with no fixture |
| 7 | `s2-core` (again) | 2945ca9 | none; S2 resumed after #2 (its pull request #4) with geocoder false-positive fixes, `ClusterConfig::max_span_s` (12 h per incident), clustering defaults from the replay corpora and `siaga-cli incidents`; the server already uses `ClusterConfig::default()` | backend fmt, clippy, all tests with Postgres, sqlx check; a 100 s replay of `hurricane_florence_2018` on the release build made 24 incidents, all in the Carolinas and Virginia (Wilmington, Charlotte, Columbia, Charleston, Raleigh, Norfolk), none at Florence, SC from the storm's name |

### Done

- **Server wired to S2's crates** (known item 1): `ClassifierGate`, `FastEmbedder::start(SIAGA_EMBED_CACHE, SIAGA_GATE_BATCH)`, `GeoNamesGeocoder` from `SIAGA_GEONAMES_PATH`, `OnlineClusterer` with `ClusterConfig::default()`, the LLM from `OpenRouterConfig::from_env()`. The server's own Clopper–Pearson, phone masking, receipt building, audit draw, gate value and reference gate are replaced by `siaga_core`'s (the bounds agree to the last bit over n ≤ 2000; the running miss rate uses `MissMonitor`). `Extractor::forget_run` (new, no-op default) is called when `maintenance::expire` deletes a run. `ClassifierGate::decide` uses s0 and s1 only, as S1 asked. `SIAGA_DEV_DOUBLES=1` still works (hash embedder, no LLM, real gate).
- **Real binary run here** with fastembed, the full GeoNames file and Postgres 16, LLM off: `/healthz` reports the commit, `/readyz` is ready, a 600× replay of the fixture event streams `run.state` with progress, decisions, incidents with places, and `llm.state` breaker open, reason `auth`. A recording of the whole run (2,426 events, `scripts/record_run.py`) passes the contract validator.
- **Console against the real server** (known item 5): the production build (`pnpm build` with `VITE_API_BASE`) under `vite preview`, driven by Playwright in fresh contexts at 1440×900 and as a Pixel 7: boot, 600× replay, urgent cards with origin labels, acknowledge round trip through the stream, incident list, LLM badge, both guarantees, α change applied by the server and redrawn, progress moving, stop. Every step passes on both; the only errors are requests to `tiles.openfreemap.org`, which this container cannot reach.
- **Server and console agree** on: `queue.snapshot` order (an LLM urgency of high sorts as if g ≥ 1), a `retry:` line (3 s) at the start of every stream, the 15 s keep-alive (already there), `run.state` while playing (already there).
- **One α dial** (known item 6): the landing uses `shared/components/AlphaDial` with the console's props; its own copy is removed.
- **Configuration names** (known item 2) agree across code, `backend/.env.example`, the server README, `backend/Dockerfile`, `render.yaml` and `.github/DEPLOY.md`. The server's unused copies of the LLM settings are removed (they carried a different default model).
- **CI** (known item 3): `SIAGA_REQUIRE_DB=1` on the backend job; a frontend `e2e` job (installs Chromium); the image job starts the server with the fixture directory it actually reads and checks `/readyz`; Lighthouse prints its layout shifts in the log. No temporary triggers are left on any workflow.
- **Deploy files** (known item 4): `render.yaml` allows `tiles.openfreemap.org` in `connect-src` (worker-src `'self' blob:` and the rewrite were already there), sets `SIAGA_TRUSTED_PROXIES=1` and `VITE_SITE_URL`, lists `SIAGA_LLM_MODEL` as a dashboard setting; `DEPLOY.md` covers `sslmode=require`, the LLM settings and the image's settings; the README points at it. `SIAGA_ENV=production` waits for the real data.
- **`.gitignore`** (known item 7): `.fastembed_cache/` and Lighthouse CI's local output.
- **Load-test SQL** (known item 8): the defaults in `loadtest/run.sh` match the migration (`jobs.status`, `decisions.message_id`); no change needed.
- **`CREDITS.md`** (known item 10): GeoNames, OpenStreetMap, OpenFreeMap, OpenMapTiles, the ONNX model, the Animate UI and Aceternity components, `@axe-core/playwright` (tests only), and the backend crates added in wave 1.

- **Real data in place of fixtures** (after `s3-ml`): the server in `SIAGA_ENV=production` loads all 19 events with their leave-one-event-out models; `render.yaml` sets `SIAGA_ENV=production`; validation and the production build pass with no fixture shipped. The regression workflow and the ML workflow run S3's `siaga-eval check` (τ recomputed from the committed calibration scores).
- **Recorded run** (`frontend/public/data/recorded-run.ndjson`, `scripts/record_run.py`): one full replay of `ecuador_earthquake_2016` at 600× on the integrated build (2ea21d4), real model and calibration, Postgres 16, fastembed, GeoNames; 3,843 events over 4.3 minutes, 2.2 MB. The LLM was off (no key) and the header says so; the console plays it with every card labelled "fallback: recorded run" and the badge "LLM down (no API key set, or the provider rejected it)".
- **Console screenshot for the landing's section 8** (`frontend/src/landing/assets/console-preview.webp`, 226 kB): the production build playing the recorded run, 1440×900 at 2×, with the basemap once the owner allowed `tiles.openfreemap.org`. The capture script now plays the recorded run instead of photographing the setup screen.
- **Lighthouse and screenshots with real data** (`frontend/lighthouse/`): mobile 99 / accessibility 100 / LCP 1.9 s / CLS 0 / TBT 24 ms; desktop 100 / 100 / 0.5 s / 0 / 0 ms; screenshots at 375, 768 and 1440 px with and without reduced motion. Lighthouse CI is green on mobile and desktop.
- **Load test** (`loadtest/results/`, from `make load` against the integrated server here, 4 vCPU Xeon 2.3 GHz, 15.7 GB): steady 50/s for 5 min, p95 2.2 ms, no errors; spikes 500/s for 60 s, p95 8.6 ms (LLM on) and 4.4 ms (LLM down), the gate queue peaked near 12,000 and drained in 83 s and 78 s. No stored message went undecided in any scenario.
- **Landing says "not run"** for B2 (LLM only) and Siaga with LLM promotion, with the reason from `eval/results/baselines_status.json`; before, the chart dropped them silently and the fail-safe section claimed `loeo.json` was missing.

- **HTML entities decoded for display** (after #2, at the owner's request): `shared/lib/entities.ts` decodes named, decimal and hex references one level, leaves unknown names and invalid code points as written, and returns plain text that React renders as text. It is applied where people read tweets: queue cards, the summary, the map's incident panel, the landing hero's post note and the problem section's strip; the console's local summary search matches the decoded text. The API, the stream, recordings, the committed corpora and the LLM keep the raw text. The console screenshot and the landing screenshots were re-taken (no entity left on the page); Lighthouse is unaffected and was not re-run.
- **LLM counters in Postgres** (after #2): `siaga-llm` gains a `QuotaLedger` trait; the server's `PgQuotaLedger` (`runs.llm_used`, `llm_daily`, migration `20261204000002`) takes one request per transaction (run row locked, day row upserted only below the limit, a refusal rolls back). The OpenRouter extractor counts through it and mirrors the counts for `llm.state`; an extractor built without a ledger counts in memory as before (the crate's tests), and `SIAGA_DEV_DOUBLES` uses S1's `OffExtractor`, which sends nothing. If the database cannot be reached, no request is sent and the message shows "failed". Tests: fake ledgers in `siaga-llm` (grant mirrored, run and day refusals, unreachable ledger) and 40 concurrent requests against Postgres with a daily limit of 10.

### Fixes across folders

- **Router test (frontend).** S4 wrapped the router test in the motion provider at S5's request; S5's `Underline` and hero flow then create an `IntersectionObserver`, which jsdom lacks. The test now stubs the observers the way S5's landing test does.
- **Image build.** With S2's real embedder, `ort` links ONNX Runtime statically and needs libstdc++; the slim Rust image had none, so the image failed at link time. `g++` in the build stage, `libstdc++6` in the runtime.
- **Connect-time events dropped by the console.** The server starts each stream with four state events at the run's head id; the console's reducer ignored every envelope at or below its last id, so after `run.state` the queue, LLM state and guarantees stayed empty until later events (a reload mid-run, a resync). The reducer now applies those four at an equal id.
- **Guarantee counted promotions as catches.** A P0 message the gate missed stopped counting as missed once the LLM promoted it or a dispatcher acted on it, against the schema ("an LLM promotion does not undo a miss"); the running FNR came out low and could hide the alarm. Misses now come from the thresholds alone.
- **Snapshots outside the log order.** The α-change snapshot and the connect-time snapshot were read apart from the append that sequenced them, so a gate batch committing in between could vanish from the queue or be counted twice. Both now read under the run row lock that every append takes.
- **Orphaned runs on reload.** Each console load creates a run; a reload left the old one playing for up to an hour, and two of those fill a client's slots. The console sends a keepalive `POST /stop` on `pagehide`; checked against the real server.
- **Lighthouse mobile CLS 0.198 on CI** (0.001 here). The hero figure moved when Barlow Condensed swapped in after the first paint; delaying that font reproduces it. The heading face now uses `font-display: optional` with the existing preload: CLS 0 with the font delayed, and the font still renders on a normal load.
- **Flaky reconnect e2e** (3 of 48 on the merged branch, 0 of 24 on `s4-console`; not caused by the console changes, checked by reverting them). The fake stream answered a reconnect's headers at once, so "Reconnecting" showed for about half a second; it now holds the headers with the data (1.5 s). 48 of 48 pass.
- **Contract: recordings and the connect-time id** (`contracts/`, `frontend/src/contract/`, Rust doc): the console's recording parser required strictly increasing ids and refused the real recording; the four connect-time state events may now repeat the head id everywhere the contract is checked.
- **Lighthouse mobile CLS on CI** turned out to be the body font, not the heading font: Lighthouse's root cause was the Public Sans swap re-wrapping the hero text under CI's wider fallback. Both faces are preloaded with `font-display: optional`; CI mobile is green.
- **Map markers and WCAG 2.5.8.** With the map rendering on CI, axe found markers of nearby incidents overlapping (and, mid-animation, under 24 px). Markers are now pointer-only (`aria-hidden`, out of the tab order); the incident list beside the map is the equivalent control with full-size buttons, the criterion's exception. The axe helper waits for running animations.
- **Load test "lost" messages.** `oha -Z` picks body lines at random, so about a third of requests repeat a message that the server deduplicates; the summary reported those as lost (5,155 of 15,000). With the database available, `messages_sent` is now the number of distinct messages stored; every one was decided.
- **Basemap credited twice.** MapLibre drops only identical attribution strings and OpenFreeMap's TileJSON words its credit differently from the console's own; the console's copy now goes once a source credits OpenStreetMap (it stays when the basemap cannot load).
- **Regression τ check** called `siaga-tau-check`, which S3 shipped as `siaga-eval check`.
- **LLM badge** said "provider rejected the key" for reason `auth`, which `siaga-llm` also reports when no key is set; it now says "no API key set, or the provider rejected it".

### Reviews

A security review and a code review of `a593e8f...integrate` ran separately from the integration work, each on its own brief (security; seams between the merged branches). No high-severity security finding.

Fixed: the run log grew by a full queue copy on every α change (only the newest snapshot is kept now); message-tag defusing in the LLM prompt covered only `</message>` (now any case, spacing and opening tags); `OpenRouterConfig`'s `Debug` printed the key; and the code-review items above (connect-time events, guarantee misses, snapshot ordering, orphaned runs), the server tests now run the production gate, merge leftovers and stale notes. Also from S1's open list: a one-time warning when `X-Forwarded-For` arrives with `SIAGA_TRUSTED_PROXIES=0`.

Left, with reasons:
- `/metrics` stays public: load counters and costs only, no message text, and the PRD lists it as an observability surface for the demo.
- serde messages in 400 bodies can quote the client's own input: JSON responses to the sender only.
- Per-IP LLM caps don't exist; the per-run cap (20) and the daily cap bound the spend, and both are kept in Postgres since #3, so a restart no longer resets them.
- A few addresses can hold all five run slots for up to an hour; the per-client caps (2 active, 10 per hour), idle stop and the new stop-on-leave limit it. Judges get "Watch a recorded run" when slots are full.
- The console does not fetch an unseen promoted message, an action on an audit card stays in the audit lane until the next snapshot, an `Idempotency-Key` is new per click, and a stopped run's stream reconnects every few seconds while the tab stays open. All are S4's known edges or minor; none breaks the demo flow.
- The ingest token is visible in `ps` during `make load` (single-user machine); images and actions are pinned by tag, not digest.

### Not done

- **Re-record the run with the LLM on**, once the OpenRouter key exists (`scripts/record_run.py`, same event).
- **Deployed checks**: Render URLs, the smoke workflow, a replay in a private window on a laptop and a phone. Only the owner can deploy; the same checks ran locally against the production build and a local server (above).
- **Load test on Render** (`LOADTEST_TARGET=render`, `render_<scenario>.json`) after the deploy.
- **B2 and Siaga with LLM promotion** (S3's request to the owner; needs the OpenRouter key).
- **`llm.state` after a restart** shows the full quota until the first request of the day refreshes the mirrored counts from Postgres; the counts themselves are enforced from the database.
- **The server's summary search** (`GET /v1/runs/{id}/summary?q=`) matches the raw text, so "&" also finds "&amp;" but "<" does not find "&lt;"; the console's local search matches the decoded text.

### Requests

- **Owner, Render and GitHub** (`.github/DEPLOY.md`): after merging, make the GHCR package `siaga-server` public; apply the Blueprint; secrets `DATABASE_URL` (with `?sslmode=require` if it has no `sslmode`), `SIAGA_INGEST_TOKEN`, and when available `OPENROUTER_API_KEY` with `SIAGA_LLM_MODEL`; GitHub secret `RENDER_DEPLOY_HOOK_URL`, variables `SIAGA_API_URL` and `SIAGA_WEB_URL`; run the smoke workflow.
- **Owner, OpenRouter:** the key and a model id, then S3's `cd ml && uv run siaga-eval b2 && uv run siaga-eval tables` and a re-recorded run.

### Decisions

- **`s3-ml` merges last**, not third as the plan says: S3 was still training when the other five were finished, and its files (`ml/`, `eval/`, result files under `data/`, `frontend/public/data/hero-sample.json`) barely overlap the others.
- **LLM configuration comes from S2's `OpenRouterConfig::from_env()`.** Without `OPENROUTER_API_KEY` or `SIAGA_LLM_MODEL` the extractor answers `breaker`/`auth` and sends nothing. `SIAGA_DEV_DOUBLES=1` keeps S1's `OffExtractor`, so a dev run never calls a provider.
- **Audit draw from `siaga-core`** (splitmix) instead of S1's SHA-256 draw: the contract only requires the seed to be recorded, and one implementation is easier to redraw from a receipt.
- **Contract clarified, not changed in shape** (`contracts/asyncapi.yaml`, `validate.py`): the four connect-time state events carry the run's latest id and are not logged, so ids never decrease but repeat for them; every stream starts with `retry: 3000`. This is S1's tested design; the alternative (logging four events per connection) grows the log with every viewer. No schema or type changed.
- **The landing's sliding dial marker is dropped** with its dial: the shared dial marks the selected stop with its own τ line, and two marker styles would be two dials.
- **Heading font `optional`, not `swap`** (above): on a slow first load the headings may show in the fallback for that page view; no shift, as the UI spec's CLS target requires.
- **Replay corpora and calibration scores stay in the repository** (about 33 MB, S3 asked): `siaga-eval check` needs the scores to recompute τ, and the server needs the corpora. The server image leaves out `data/calibration-scores/`, `data/parity/` and `data/stats/`, which it never reads.
- **Recorded run of `ecuador_earthquake_2016`**, not the hero's Harvey: Harvey takes 19 minutes at 600×, too long for a fallback a judge watches in real time; Ecuador takes 4.3 minutes with 646 urgent posts.
- **Load test with `SIAGA_RATE_PER_IP` raised** on the local server: the default per-IP limit (600 a minute) would have measured the limiter, not the pipeline. The per-IP limit stays at its default in `render.yaml`. These are ingest latencies; the gate's own per-message latency is in `/metrics` (`siaga_stage_seconds`).
- **Fonts `optional` for the body face too**: on a slow first visit the page may stay in the fallback font for that view, instead of shifting; the UI spec's CLS target requires it.

## S8: docs and submission

Dec 4, 2026 (WIB). Branch `s8-docs`, from `main` at f099670. Pull request #5 (draft).

### Done

- **README.md**: live URL and video placeholders on line 3; what Siaga does; the guarantee in plain words with its assumption; three generated claims (`headline` block); a "real vs simulated" table checked against the logs and files; evaluation (generated `eval` block); scale (generated `load` block, labelled "measured on the build machine, not on the hosted instance", with the machine from the result files); a Mermaid architecture diagram and component table; demo walk-through; reproduce steps as run from a clean clone; limits; layout and development; licence placeholder.
- **Table generator** (`ml/src/siaga_ml/tables.py`): `siaga-eval tables` still writes `eval/results/README_TABLES.md` unchanged, and now also fills `<!-- tables:begin NAME -->` blocks in `README.md` (`headline`, `eval`, `load`). The "not run" lines under the LOEO table name their method in table order ("B2 (llm_only): not run. <reason>"). `siaga-eval tables --check` exits 1 when either file differs from what the result files produce. `ml/tests/test_tables.py` (7 tests) runs the check on the committed files, so CI's `ml` workflow fails on drift.
- **CREDITS.md**: HumAID (CC BY-NC-SA 4.0, revision, derived files), GeoNames (CC BY 4.0), OpenStreetMap (ODbL), all-MiniLM-L6-v2 and the pinned ONNX export, OpenRouter, OpenFreeMap, OpenMapTiles, hosting services, the three fonts with designers and OFL, DESIGN.md's source, the Animate UI notice, the four Aceternity components, technique credits for the seven references the UI spec marks as used, methods (Clopper–Pearson, Learn then Test, RCPS, KnowNo), the "built from December 1 to 7, 2026" statement, and the full dependency lists generated from the three lockfiles by `docs/submission/credits_deps.py` (428 crates, 168 npm packages, 59 Python packages).
- **docs/submission/**: `devpost.md` (Devpost sections, English), `video-script.md` (3:30, six scenes per the storyboard, works without the LLM and without a live URL), `thumbnail.png` (1800×1200, 3:2, 488 KB) with `thumbnail.html` and `render-thumbnail.mjs` (DESIGN.md tokens, self-hosted fonts, the 400 real hero-sample posts and the console screenshot), `CHECKLIST.md` (the PRD checklist item by item, and the owner's steps in order).
- **scripts/submission-check.sh**: fails on any `OWNER-TODO(` left in tracked files, `LINKS.video` null, the footer's "Team Siaga"; runs `validate.py --production`, the README tables check and a check that every percentage, "N of 18" and millisecond figure in the Devpost text and video script is in the README; with `SIAGA_API_URL` and `SIAGA_WEB_URL`, checks `/healthz` (waiting up to 3 minutes) and the landing. shellcheck clean. Today it fails on the placeholders, the video link and the team names, as it should.
- **Makefile**: `make api-release` (the server optimised), used for `make load`.
- **Clean clone** (fresh `git clone` of `main` f099670 into an empty directory, Makefile patched with `api-release` only; nothing it produced is committed):
  - `make load`: passed. Postgres 16 from `/usr/lib/postgresql/16/bin` (no Docker), `oha` 1.17.0 by `cargo install` (about 6 min), server release build 7 min 12 s (cold, crates already fetched), the run itself 12 min 29 s; 0 errors and 0 lost in all three scenarios. Its latencies are higher than the committed ones (p95 9.8 / 42.3 / 71.9 ms) because `make eval` was training on the same four vCPUs at the time.
  - `make eval`: passed, 72 min 37 s wall time on 4 vCPUs (246 min CPU), exit 0. Downloads: HumAID 220 MB into `data/raw/` (plus the embedding model), Python environment about 400 MB in the uv cache. Every table in `README_TABLES.md`, and `data/models/final.json`, `data/calibration/final.json`, `data/parity/final.json` and `eval/results/loeo.json` came out identical apart from `commit` and `generated_at`. It rewrites 100-odd committed files (stats, models, calibration, replays, results), which `git diff` shows; the stats step warns that the tree is dirty from then on, as expected.
- **Checks**: `uv run pytest` in `ml/` (51 pass), ruff check and format, `siaga-eval tables --check`, `validate.py --production`, shellcheck on the new script; CI on the pull request: `ml`, `contracts`, `regression`, `ops` green.

### Where each number comes from

| Number (README, Devpost, video) | File | Field |
|---|---|---|
| 1.8% [1.3%, 2.5%] missed P0 at α 5%, in-distribution | `eval/results/in_distribution.json` | `results[method=siaga, alpha=0.05, target=p0].fnr`, `fnr_ci_low`, `fnr_ci_high` |
| 3.5% [2.1%, 5.5%] missed requests at α 5% | same | `target=requests` |
| 56.6% read, 43.4% fewer | same | `read_share` (and 1 − it) |
| 6.7% keyword, 25.2% threshold 0.5 | same | `method=keyword` / `threshold_0_5`, `fnr` |
| 16 of 18 events within α 5%; two over | `eval/results/loeo.json` | `results[siaga, 0.05, p0].n_events − violations` |
| 1.8% [1.5%, 2.1%] pooled, 65.3% read (LOEO) | same | `fnr`, CI, `read_share` |
| 76,484 tweets, 19 disasters | `eval/results/loeo.json` + `lockbox.json` | generated in the README's headline block: `results[siaga, 0.05, p0].n_messages` of loeo (74,604, 18 events) + lockbox `results[0].n_messages` (1,880, 1 event) |
| 1e-5 parity on 2,000 messages | `data/parity/final.json` | tolerance and message count (S3 log) |
| 500/s for 60 s, p95 8.6 ms, 0 errors, all decided | `loadtest/results/spike_10x.json` | `requested_rps`, `duration_s`, `p95_ms`, `n_errors`, `decisions_stored` = `messages_sent` |
| Build machine specs | `loadtest/results/*.json` | `machine` |
| 400 Hurricane Harvey posts (thumbnail) | `frontend/public/data/hero-sample.json` | `messages` |
| 3% audit sample | `backend/crates/server/README.md` | `SIAGA_AUDIT_RATE` default 0.03 |

### Not done

- **Live URL, video, team names, 21st.dev URLs, 8B copyright lines**: owner only (the code licence is done: MIT); placeholders `OWNER-TODO(live-url)`, `OWNER-TODO(video-url)`, `OWNER-TODO(21st-urls)`, `OWNER-TODO(8b-license)`, and the footer's "Team Siaga". `scripts/submission-check.sh` lists them.
- **Thumbnail uses the console screenshot from pull request #3** (`frontend/src/landing/assets/console-preview.webp`, not yet on `main`): `thumbnail.png` is committed; `thumbnail.html` renders it again once #3 is merged.
- **No numbers for LLM results or cost per 1,000 messages**: not measured; the README, Devpost text and video say so.
- **`docs/BUILD_LOG.md` S8 section**: added at the end, after merging `origin/main`.
- **Tag `v1.0-submission`**: not created (the orchestrator sets it on the owner's word).

### Requests

- **Owner**: the steps in `docs/submission/CHECKLIST.md`, in order. Also: the repository is private today; it must be public before the Devpost draft. Secrets and variables to set (never in the repo): Render `DATABASE_URL`, `SIAGA_INGEST_TOKEN`, `OPENROUTER_API_KEY`, `SIAGA_LLM_MODEL`; GitHub secret `RENDER_DEPLOY_HOOK_URL`; GitHub variables `SIAGA_API_URL`, `SIAGA_WEB_URL`; for B2, `OPENROUTER_API_KEY` and `SIAGA_B2_MODEL` on the evaluation machine.
- **S7 / orchestrator, frontend**: `LINKS.preregistration` in `frontend/src/landing/links.ts` points at `blob/main/PREREGISTRATION.md`, which does not exist; the file is `eval/PREREGISTRATION.md`.
- **S7 / orchestrator, CI**: add `README.md` to the `paths` of `.github/workflows/ml.yml` (push and pull_request), so a README-only edit runs `ml/tests/test_tables.py`; optionally a step `uv run siaga-eval tables --check`.

### Decisions

- **Generated claims, not typed ones.** The headline bullets (now including the data count) are generated at α = 5% (the default α) from the in-distribution and LOEO files, so they change with the results. The Devpost text and video script cannot be generated; the submission check compares their numbers with the README instead.
- **"Within α" means FNR ≤ α**, the complement of `violations` (FNR > α) in `loeo.json`.
- **Load-test table** shows "Requests" and "Distinct messages stored" separately (oha repeats bodies; the server deduplicates), and says the "LLM on" runs had no key, so no LLM requests were sent.
- **`make api-release`** added instead of changing `make api`: `make api` stays the fast-compiling dev server; a debug build would measure the debug build.
- **Code licence: MIT** (owner, Dec 4). `LICENSE` reads "Copyright (c) 2026 the Siaga team"; README and CREDITS say the code is MIT and the HumAID-derived files stay CC BY-NC-SA 4.0.
- **Frontend on Vercel, API on Render** (owner, Dec 4). Overrides the UI spec's Render Static Site; everything else that section asks for is kept: SPA rewrite, CSP `connect-src` with the API, CORS on the API for the site's origin only (`SIAGA_ALLOWED_ORIGIN`, now entered when the Blueprint is applied), `VITE_API_BASE` at build time, self-hosted fonts. `vercel.json` ports the build, rewrite, headers and build filter from the old `siaga-web` service.
- **CSP `connect-src` allows `https://*.onrender.com`** instead of the exact API origin, so an API URL other than `siaga-api.onrender.com` needs only a Vercel setting and a redeploy, not a commit.
- **Code licence left to the owner**, with `OWNER-TODO(license)` so the submission check catches it. CREDITS.md states the HumAID-derived files stay CC BY-NC-SA 4.0 whatever the code licence.
- **Technique credits**: the 21st.dev author is named only where it is known from the UI spec (Peak Chart, Louis Studios); the others wait for the owner's URLs.
- **Thumbnail** carries no numbers, so it cannot go stale; its source line names the real data.

## Deploy: live checks

Dec 4–5, 2026 (WIB). After S8, the owner deployed the site on Vercel (https://siaga-three.vercel.app) and the API on Render (https://siaga-api-p38h.onrender.com) by `.github/DEPLOY.md`. This work starts from `main` at a67acb7.

### Done

- **Live smoke test.** The `smoke` workflow, run by hand: the API's `/healthz` is ok (version 0.1.0, commit 441a032), the landing loads without console errors and its own `/healthz` request succeeds (so `VITE_API_BASE`, CORS and the CSP agree), and `/console` opens directly. `/readyz` answers `ready` (database ok, model ok).
- **Live LLM check.** One replay of `ecuador_earthquake_2016` at 120× on the live API, its stream recorded for 150 s: 155 decisions and 127 extraction events. The LLM was on and spent the run's whole quota (20 calls), but no extraction came back `ok` (120 `breaker`, 7 `quota`), and the breaker opened four times with reason `errors`.
- **Cause.** The server's request, sent from the build container to `nvidia/nemotron-3.5-super-vl:free`, came back HTTP 200 with `finish_reason` `length`, 512 reasoning tokens and empty content. The free models with structured outputs reason by default, and `max_tokens` 512 leaves no room for the answer: Nemotron 3.5 Super VL and LFM 3 1.7B returned nothing, ERNIE 5.5 Flash Preview stopped in the middle of the JSON (Particle 1, the fourth, was rate-limited upstream when tried). With `"reasoning": {"enabled": false}`, Nemotron (1.4 s, 82 tokens) and ERNIE (1.5 s, 68 tokens) answered with valid JSON. Raising `max_tokens` to 2048 with reasoning on also worked for Nemotron, in 12.1 s and 1,171 tokens.
- **Fix** (`backend/crates/llm`). Requests carry `"reasoning": {"enabled": false}` unless `SIAGA_LLM_REASONING=model`, which keeps the model's default for a model without the `reasoning` parameter (with `provider.require_parameters` such a model would find no endpoint). `max_tokens` stays 512. Tests: the body in strict and JSON mode, the `model` setting, and the mock round trip. `cargo test -p siaga-llm` (14 + 23 pass), `cargo fmt --all --check`, and `cargo clippy -p siaga-llm -p siaga-server --all-targets -- -D warnings` are clean.

### Not done

- **The fix is not live yet.** It reaches Render after the merge: the image workflow builds the image and calls the deploy hook (`RENDER_DEPLOY_HOOK_URL`, set by the owner), then the smoke workflow waits for the new commit. The live LLM check is repeated after that.

### Decisions

- **No $10 OpenRouter credit** (owner, Dec 4). The account stays on the free tier: 50 free-model requests a day for the whole account, shared by the live demo and any evaluation. B2's 500 pre-registered messages cannot finish before the deadline at that rate, so B2 and Siaga with LLM promotion stay "not run"; their recorded reason ("no key") is corrected to the quota in the next docs change. `SIAGA_LLM_PER_DAY` stays 50.
- **Reasoning off by default** rather than a larger `max_tokens`: the answer is a short JSON object, and with reasoning on Nemotron took 12.1 s instead of 1.4 s.

## Landing polish and credits

Dec 4, 2026 (WIB). The owner's requests after looking at the deployed landing: no pause buttons, a background that is clearer and behind every section, the landing scrubbed with the scroll, and a footer wordmark that spans the page from left to right. Also the two credit placeholders the owner could not fill. Same pull request as the reasoning fix (`docs/build-log/deploy.md`).

### Done

- **Pause buttons removed.** The nav's "Pause motion" toggle (with its `localStorage` key `siaga:motion-paused`) and the hero's own Pause button are gone. `useMotionPreference()` returns `reducedMotion` and `animate` only: automatic motion runs unless the system asks for reduced motion. The strip still stops on hover and focus, and the hero flow while a post is under the pointer.
- **Glyph backdrop behind every section.** The Animate UI GlyphBackground was confined to the top 46 rem of section 2, under a dark radial overlay, with the glyphs at rest at brightness 0, the haze at 0.1 and glow `#3A414C`. It is now one backdrop fixed behind the whole landing (`frontend/src/landing/backdrop/`), with no overlay: rest 0.1, haze 0.5, glow `#5A6473`. The pointer trail follows the pointer over the whole page (`windowPointer`), and the haze drifts with the scroll while the rings keep their place on the page (`followScroll`). Section 2 starts its P0 rings on it through `backdropControl`. Cards and charts stay opaque above it.
- **Scroll scrubbing.** Section headings light up word by word as they scroll in (GSAP SplitText on a ScrollTrigger with `scrub`, from 92% to 52% of the screen), and the paragraph under each heading fades and rises as one block. Blocks (`Reveal`) rise 72 px, grow from 96% and fade in tied to the scroll position (motion's `useScroll`), in place once their top is a third of the way up the screen; scrolling back runs both backwards. In the first chunk, a reading-progress line under the nav follows the page and the hero moves off as it leaves the screen (CSS scroll-driven animations). With reduced motion nothing is split or moved.
- **Footer wordmark across the page.** "siaga" is exactly as wide as the footer: the ink of the first and last letter touches the page gutters, and the box is as tall as the ink. The dot grid tiles the box, each dot's size follows the word's coverage of its cell, and the dots come in from below, left to right, as the footer scrolls into view (the push from the pointer is kept). The footer's links and bottom line moved from the centred `max-w-6xl` column to the full page width, on the same gutters.
- **Credits** (`CREDITS.md`). The four 21st.dev pages are linked with their authors: [halftone wordmark footer](https://21st.dev/@kedhareswer/components/halftone-wordmark-footer) (Kedhareswer Naidu), [animated underline](https://21st.dev/@preetsuthar17/components/animated-underline) (Preet Suthar), [particle drift](https://21st.dev/@mengto/components/particle-drift) (Meng To) and the author hero, [Portfolio Hero](https://21st.dev/@clevision/components/elias-author-hero) (Clevision); the [Peak Chart](https://21st.dev/@louisstudios/components/peak-chart) row links its page too. The 8B paragraph says the templates are MIT and that Siaga took layout patterns from them, no code. No `OWNER-TODO(21st-urls)` or `OWNER-TODO(8b-license)` is left; `docs/submission/CHECKLIST.md` marks the credits done.
- **Checks.** The frontend's `lint` (the 4 warnings in console and shared files that were there before), `typecheck`, `test` (21 files, 103 tests; each commit on its own also typechecks and passes its tests) and `build` scripts. First chunk 120.20 KB gzip (was 121.80: the toggle and the hero's Pause button are gone); the sections chunk 68.93 KB gzip (was 74.09); the glyph backdrop is its own chunk, 6.25 KB gzip.
- **Browser check** of the production build in headless Chromium at 1440×900 and 390×844, and at 1440×900 with reduced motion: before any input the page requests neither the sections nor the backdrop chunk; after the first scroll the glyphs show behind every section; the wordmark runs from gutter to gutter (32 to 1408 px and 702 px tall at 1440, 16 to 374 px and 183 px tall at 390); there is no pause or play button; the only console error is the `/healthz` request, which the local preview proxies to an API that is not running.

### Not done

- **The animated backdrop on a real GPU.** Chromium here has only software WebGL, where the field is drawn once and does not loop (the S5 rule). The drifting haze and the rings were checked by forcing the animated path in a local build, not committed. On a laptop with a GPU, scroll the landing and watch for dropped frames.
- **Lighthouse** was not run locally; the `lighthouse` workflow on the pull request checks the budgets.

### Decisions

- **No pause buttons** (owner, Dec 4). This overrides the UI spec, which asked for a pause button on automatic motion that lasts more than 5 seconds (WCAG 2.2.2, Pause, Stop, Hide) and a global "Pause motion" in the nav. The system's reduced-motion setting is now the only switch; the strip and the hero flow still stop on hover.
- **The backdrop loads on first intent, a pointer move included.** It is a separate chunk, so the S5 rule holds: a page that is only opened (Lighthouse, a link preview) loads neither the sections nor any WebGL. Unlike the sections it also loads on the first pointer move, because the pointer trail is drawn on it.
- **WebGL on an OffscreenCanvas, shown through a `bitmaprenderer` canvas.** In Chromium with software compositing, an opaque composited layer over the WebGL canvas (the sticky nav, cards with `will-change`) left an empty band in the canvas, mirrored vertically: at the bottom of the screen, as tall as the nav. Minimal pages showed it with WebGL and not with a 2D canvas or a translucent layer. Drawing on an OffscreenCanvas and handing each frame over with `transferToImageBitmap()` avoids it, with the same premultiplied colours. A browser without OffscreenCanvas draws on the canvas directly.
- **Two kinds of scroll animation.** What is on the first screen uses CSS scroll-driven animations, so the first chunk carries no animation library; browsers without them show the page still. The lazy chunk uses GSAP for the headings and motion for the blocks, never both on one element. `ScrollTrigger.refresh()` runs, 150 ms after the page height last changed, because sections grow as their result files load and ScrollTrigger measures only on load and resize.
- **Wordmark size from the font.** The box's width-to-height ratio is the word's ink in Barlow Condensed 600, measured with `measureText` once the font is loaded (1.96 until then), so the letters touch the gutters at every width. The grid step is about a 150th of the width, between 6 and 14 px.
- **How the credits were found.** The 21st.dev pages were found again by their titles (halftone wordmark footer, animated underline, particle drift) and, for the author hero, by its page address and the portrait and book carousel the team had noted. The 8B copyright line is not recorded: the zips are not in the repository or in this environment, and the UI spec notes only that each zip carries an MIT LICENSE, read on Dec 4. No 8B code is in the repository, so no notice is copied.

## API outage after the deploy

Dec 5, 2026 (WIB). PR #7 (the LLM reasoning fix, `docs/build-log/deploy.md`) was merged at 04:18. The image workflow called the deploy hook at 04:22:15, and the API answered `/healthz` with commit 57b4467 at 04:22:39. From 04:23 it answered 502 (`x-render-routing: no-deploy`), except for a few seconds every few minutes. This work starts from `main` at 57b4467.

### Done

- **What was seen from outside.** The `smoke` workflow after the deploy waited 68 s until `/healthz` answered, then failed: four seconds later the landing's own `/healthz` request came back without a CORS header, as Render's 502 page does. A replay of `ecuador_earthquake_2016` at 120×, started at 04:22:58, streamed 22 `run.state` events and no `message.decided` in 26 s before the connection dropped. Polled every few seconds from 04:45, the API was up for a few seconds, once about 20 s, every few minutes, and `/readyz` then reported the database and the model ok. `/metrics` in one of those windows: 256 gate jobs running and 1,448 queued, 1,359 cluster jobs queued.
- **Cause, reproduced.** The release server ran here with the image's settings (real embedder, GeoNames, `SIAGA_ENV=production`, no LLM key) against local Postgres, in a cgroup with the free instance's limits (0.1 CPU, 512 MB):
  - A fresh 120× replay of `ecuador_earthquake_2016` (posts of at most 147 characters) ran for 120 s at about 230 MB, `/healthz` under 0.1 s.
  - The server killed 20 s into that replay and restarted with the run's last tick 10 minutes back: the first tick stored about 800 posts at once (position 28 to 825). The gate worked through them in batches of 64; the peak was 343 MB, and nothing failed.
  - The same with `kerala_floods_2018`, whose posts reach 945 characters (cut at 256 tokens): the resident memory went from 372 MB to 510 MB while a batch was embedded, and the kernel killed the server (exit 137, `oom_kill` 1).
  - The console's defaults (`california_wildfires_2018`, the first event in the list, at 300×), from a fresh start: the gate fell behind within 90 s and began to claim full batches of 64; 363 MB at 150 s.

  The free instance cannot keep up with a dense event at a high speed, so the gate's batches fill to 64 posts. One ONNX run over 64 posts of up to 256 tokens needs more memory than the instance has left. After the kill the run is still `playing`, so the replay sends at once what the downtime would have played; the killed batch's jobs are taken again when their 30 s lease runs out; and the next full batch kills the server again. That matches the short up times seen from outside. Render's own Events and Logs were not seen here.
- **Fix.**
  - `siaga-core`: the embedding thread embeds in ONNX runs of at most 16 texts (`MAX_TEXTS_PER_RUN`), whatever the size of the gate's batch. Test: 40 texts in one call reach the backend as 16, 16 and 8, in order.
  - `siaga-server`: a replay tick plays at most 2 s of wall time (`MAX_TICK_GAP_S`). After a restart a run goes on from where it stopped. Test: a 60× run whose last tick was 10 minutes ago advances at most 120 s of event time in one tick.
  - `render.yaml`: `SIAGA_GATE_WORKERS=1` and `SIAGA_GATE_BATCH=16` for the free instance. The server README and `.github/DEPLOY.md` say why.
- **Checks.**
  - The `kerala_floods_2018` restart again, with the fix and the default settings (2 gate workers, batches of 64): after the restart the replay went on from where it stopped (14 posts by the first sample, against 347 at once without the fix), the peak was 310 MB, no kill, `/healthz` under 0.1 s, and the gate's backlog was gone after 110 s.
  - The same restart with the old binary and only `SIAGA_GATE_WORKERS=1`, `SIAGA_GATE_BATCH=16`: peak 311 MB, no kill. This is the stopgap the owner can set in the Render dashboard before the merge.
  - `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings` and `cargo test --workspace` against Postgres with `SIAGA_REQUIRE_DB=1`, all passing. Also the real-model embedding test (`--ignored`), and score parity (`scripts/ci/check_parity.py`: 2,000 messages, largest difference 1.44e-06, the same as CI reported on `main`).

### Not done

- **The fix is not live.** It needs the merge; the image workflow then deploys it. Before that, the owner can set the two variables by hand in Render (Environment). The owner was asked to.
- **The live LLM check** after the reasoning fix: the account's 50 requests for Dec 4 (UTC) were spent until 07:00 WIB on Dec 5, and then the API was down. It is repeated once the API stays up.
- **The live database's backlog** (about 1,700 gate jobs and 1,360 cluster jobs) is worked off by the fixed server. Until it is, new runs wait behind it, because jobs are claimed oldest first across runs.
- **A dense event at a high speed still outruns the free instance.** The gate falls behind and the console shows decisions late; nothing slows the replay to the gate's pace.
- **A job whose worker died is taken again without limit**: the claim does not look at `attempts`, so a batch that killed the process every time would keep doing so. Not changed: with bounded ONNX runs no batch was found that does.
- **The load test** (`loadtest/results/`) ran before this change; its numbers were not measured again.

### Decisions

- **Bound the ONNX run in the embedder**, not only the gate's batch in `render.yaml`. A smaller `SIAGA_GATE_BATCH` also bounds it, but only where it is set; the code's bound holds everywhere.
- **16 texts per ONNX run**: in the reproduction, gate batches of 16 peaked at 311 MB, against 510 MB and a kill with 64.
- **A replay does not make up downtime.** The module already said that a replay continues from the stored position after a crash; the position was kept, but the clock then jumped by the downtime times the speed. 2 s is eight ticks, so a normal tick does not reach it.
- **One gate worker on Render**: there is one embedding thread, so a second worker adds no throughput at 0.1 CPU.
