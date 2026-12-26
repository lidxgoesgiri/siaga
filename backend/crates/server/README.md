# siaga-server

The API, the SSE stream and the workers, in one binary. Postgres holds everything that must
survive a crash: messages, the job queue, decision receipts, actions and the per-run event log.

## How a message flows

1. **In.** The replay driver (every 250 ms, per playing run), `POST /v1/messages` (webhook, bearer
   token), `POST /v1/runs/{id}/import` (a visitor's own list, at most 300 messages a run) or
   `POST /v1/runs/{id}/messages` (one typed message) store the message and a `gate` job in one
   transaction. Only the text with phone numbers masked is stored. A run of the event
   `own_messages` has no posts to replay: it is fed only by the other three, uses the `final` model,
   starts with its LLM off, and looks its places up in the run's `country`. A message whose (run, keyed
   HMAC-SHA256 of source, text as received and sent_at) or (run, source, external_id) is already
   stored is a duplicate and maps to the stored id.
2. **Gate.** Gate workers claim jobs with `FOR UPDATE SKIP LOCKED` and a lease, embed the masked
   texts (what the classifier was trained and calibrated on),
   score them with the run's model, decide at the run's alpha, draw the audit sample (deterministic
   from the run's seed and the message id), and write the receipt, the `message.decided` event and
   any follow-up `extract` job in one transaction. A job whose lease ran out (its worker died) is
   claimed again; receipts are inserted `ON CONFLICT DO NOTHING`, so the second run has no effect.
   A message typed into the console is decided out of turn, in a batch of its own, so it does not
   wait behind the posts a replay has queued.
3. **LLM.** Extraction workers fill the fields of queue cards and check doubt-band messages
   (`g >= SIAGA_DOUBT_BAND`) for promotion. Promotion only adds to the queue. The server asks
   Adaption, then Gemini, then Groq, then OpenRouter, each only with its key. A rate limit or an
   error hands the request to the next one; each provider has its own breaker, so a spent daily
   quota or credit balance, a refused key or an outage keeps that provider out while the others
   answer. Without any key every
   extraction reports status `breaker` (reason `auth`) and nothing is sent; the gate is unaffected.
4. **Incidents.** With `SIAGA_GEONAMES_PATH`, queue cards with a place go through geocoding and
   clustering (`cluster` jobs). The clustering reuses the gate's embedding of the message when it is
   still in memory. The place is the LLM's location, or whatever place the whole text names when that
   one is unknown. A replayed post goes by its text alone: which ones the LLM has read depends on the
   calls a run has left, and the same replay should make the same incidents.
5. **Drafts.** The second open, likely urgent report of an incident opens a draft (`draft` job, one
   open draft per incident). The worker waits until no report sent before it is still on its way to
   the map, 60 seconds at most, so the same replay asks the same questions. It then asks the LLM for
   one step at a time: search the run once, draft an assignment, or say there is nothing to assign,
   in four answers at most. Plain code (`siaga_core::agent`) checks each draft against the reports it
   cites and sends it back with the reasons. Without an LLM, or when none of its drafts pass, rules
   write one from the urgent reports. Each step is a `draft.updated` event. Only
   `POST /v1/drafts/{id}/decision` assigns reports, the way a dispatcher's own action does; every
   draft that found nothing doubles how many reports the incident needs for the next one.
6. **Out.** Every change appends events to `run_events` in its own transaction; `NOTIFY` wakes the
   SSE streams. `GET /v1/runs/{id}/stream` sends the current state first, then the log; with
   `Last-Event-ID` it replays what was missed, or sends a fresh snapshot when more than 1,000
   events behind.

While no run is live, the server hardly touches the database: replays stop, and the guarantee ticker
and the workers look every 10 seconds instead of two to four times a second. A new run or job wakes
them at once. A hosted database limits what is read from it in a month, and a server nobody uses
must not spend that.

The line is drawn at read time from the stored scores, so an alpha change re-gates every
unactioned message without touching a receipt (receipts are immutable: a trigger refuses updates).
The change is one transaction: the new alpha, an extraction job for every card that moved up, the
new queue snapshot, the guarantee and every incident whose open urgent count changed.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | (required) | Postgres; migrations run at startup |
| `PORT` | 8080 | HTTP port |
| `SIAGA_COMMIT` | | Commit shown by `/healthz` |
| `SIAGA_ENV` | | `production` refuses fixture data and `SIAGA_DEV_DOUBLES` |
| `SIAGA_DATA_DIR` | `../data` | `events.json`, `replay/`, `models/`, `calibration/`; falls back to the fixtures when it has no replayable event |
| `SIAGA_FIXTURE_DIR` | `../contracts/fixtures/data` | Fixture fallback |
| `SIAGA_INGEST_TOKEN` | | Bearer token for `POST /v1/messages`; unset means 401 for all |
| `SIAGA_DEDUP_KEY` | random per process | Key of the dedup hash (HMAC-SHA256 of source, text as received and send time); set it so duplicates are found across restarts |
| `SIAGA_METRICS_TOKEN` | | Bearer token for `GET /metrics`; unset keeps the metrics public (no message text, no secret) |
| `SIAGA_ALLOWED_ORIGIN` | | The static site's origin for CORS; unset means same-origin only |
| `SIAGA_TRUSTED_PROXIES` | 0 | Proxies whose `X-Forwarded-For` entry is trusted (1 on Render) |
| `RENDER_EXTERNAL_URL` | | This server's public address; Render sets it. With it the server asks its own `/healthz` every 5 minutes until January 9, 2027, 17:00 UTC, so that Render's free plan does not put it to sleep |
| `SIAGA_MAX_RUNS` | 5 | Runs playing or paused at once |
| `SIAGA_RUN_TTL_S` / `SIAGA_RUN_IDLE_S` | 86400 / 1800 | Run deletion / stop after being paused this long |
| `SIAGA_AUDIT_RATE` | 0.03 | Audit sample share below the line |
| `SIAGA_GATE_WORKERS` / `SIAGA_GATE_BATCH` | 2 / 64 | Gate workers and their batch size (1 / 16 on Render's free instance, `render.yaml`). However large the batch, one ONNX run embeds at most 16 texts |
| `SIAGA_EXTRACT_WORKERS` | 4 | Extraction workers (the LLM's own limit is `SIAGA_LLM_CONCURRENT`) |
| `SIAGA_JOB_LEASE_S` / `SIAGA_JOB_MAX_ATTEMPTS` | 30 / 5 | Job lease and attempts before a job is parked as `failed`. An extraction holds its lease for at least 300 s: its LLM call can wait for a rate-limit slot |
| `SIAGA_MAX_QUEUE_DEPTH` | 20000 | Queued gate jobs above which ingest answers 429 |
| `SIAGA_DOUBT_BAND` | 0.8 | Lowest g sent to the LLM for promotion |
| `SIAGA_REPLAY_TICK_MS` | 250 | How often the replay sends the next due messages |
| `SIAGA_RATE_PER_IP` | 600 | `/v1` requests per minute per client IP |
| `SIAGA_TRY_PER_RUN` / `SIAGA_ACTIONS_PER_RUN` / `SIAGA_CONTROLS_PER_RUN` | 10 / 240 / 30 | Per-run limits per minute (typed messages are also limited to twice `SIAGA_TRY_PER_RUN` per client) |
| `SIAGA_MAX_RUNS_PER_IP` / `SIAGA_RUNS_PER_IP_HOUR` | 2 / 10 | Active runs and run creations per client |
| `SIAGA_RUN_MAX_PLAY_S` | 3600 | A run still playing this long after creation is stopped |
| `SIAGA_MAX_STREAMS_PER_IP` / `SIAGA_MAX_STREAMS` | 6 / 200 | Open SSE streams per client and in total |
| `SIAGA_DB_MAX_CONNECTIONS` | 10 | Pool size |
| `ADAPTION_API_KEY`, `SIAGA_ADAPTION_MODEL` | `nemotron-SEA-LION-v4.8-120b-a12b` | An open model hosted by Adaption, asked first; skipped without the key |
| `GEMINI_API_KEY`, `SIAGA_GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini, asked second; skipped without the key |
| `GROQ_API_KEY`, `SIAGA_GROQ_MODEL` | `openai/gpt-oss-20b` | Groq, asked third; skipped without the key |
| `OPENROUTER_API_KEY`, `SIAGA_LLM_MODEL` | | OpenRouter, asked last; both needed. Without any key the LLM is off |
| `SIAGA_LLM_FALLBACK_MODELS`, `SIAGA_LLM_BASE_URL`, `SIAGA_LLM_REFERER` | | OpenRouter's comma-separated fallback models, API base and attribution header |
| `SIAGA_LLM_PER_MINUTE` / `SIAGA_LLM_PER_RUN` / `SIAGA_LLM_PER_DAY` / `SIAGA_LLM_CONCURRENT` | 20 / 20 / 50 / 4 | This server's LLM call limits across providers, read by `siaga_llm::LlmConfig::from_env` |
| `SIAGA_LLM_REASONING` | `off` | `off` asks for as little reasoning as each provider allows (OpenRouter `reasoning.enabled: false`, Adaption `reasoning_effort: none`, Gemini `minimal`, Groq `low`): reasoning models otherwise can spend all 512 tokens on it, leaving no answer. `model` sends none of these, for a model without the parameter |
| `SIAGA_GEONAMES_PATH` | | GeoNames `cities15000.txt`; unset means no incidents |
| `SIAGA_EMBED_CACHE` | `.fastembed_cache` | fastembed model directory (the image sets `/opt/siaga/models`) |
| `SIAGA_DEV_DOUBLES` | | `1`: hash embedder, reference gate and no LLM, for tests and quick runs without the model download. Scores mean nothing |
| `RUST_LOG` | `info` | Log filter; logs are JSON |

## Development

```bash
# A local Postgres (make db), then:
export DATABASE_URL=postgres://siaga:siaga@localhost:5432/siaga
cargo run -p siaga-server                       # migrates, loads data, serves on :8080
SIAGA_DEV_DOUBLES=1 cargo run -p siaga-server   # without the embedding model: scores mean nothing

# A replay to the terminal
RUN=$(curl -s -X POST localhost:8080/v1/runs -H 'content-type: application/json' \
  -d '{"event":"synthetic_hurricane_2017","speed":600}' | jq -r .id)
curl -N localhost:8080/v1/runs/$RUN/stream
```

Queries are checked at compile time by sqlx. After changing one, with a migrated database in
`DATABASE_URL`, run `cargo sqlx prepare --workspace` and commit `backend/.sqlx/`. Builds without
a database use that data (`SQLX_OFFLINE=true`).

Per-client limits key IPv4 addresses whole and IPv6 addresses by their /64.

Tests: `cargo test -p siaga-server`. The database tests create one database per test on the
server in `DATABASE_URL` (the user needs `CREATEDB`); without `DATABASE_URL` they print
`skipped` and pass, unless `SIAGA_REQUIRE_DB=1`.
