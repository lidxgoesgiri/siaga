# Siaga

**Live demo:** https://siaga-three.vercel.app · **Video (3:30):** OWNER-TODO(video-url) · No login needed.

Siaga sorts messages sent during a disaster so that dispatchers read the urgent ones first, and it states how many urgent messages it may miss. An operator picks α, the share of urgent messages Siaga is allowed to miss. Siaga then sends everything it cannot safely set aside to the dispatcher's queue, and the rest to a low-priority summary that stays searchable.

Built for the [Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/), December 1–7, 2026. The evaluation and load numbers on this page are generated from result files committed to this repository (see [How the numbers get here](#how-the-numbers-get-here)).

![The Siaga console during a live replay of Hurricane Maria: the dispatcher's queue, the incident map, the α dial and the guarantee panel](frontend/src/landing/assets/console-preview.webp)

_The console on the hosted demo, about fifty seconds into a replay of Hurricane Maria at 300×._

## The guarantee, in plain words

A small classifier scores each message. Two thresholds, one for all urgent messages and one for requests for help, are chosen on labelled messages the classifier never trained on, so that with 95% confidence at most α of each kind falls below its threshold. A message goes to the queue when either score clears its threshold.

The assumption: new messages must resemble the calibration messages. A new disaster can break that, so the evaluation also holds out each disaster in turn (leave-one-event-out) and reports where the limit failed.

<!-- tables:begin headline -->
- **The limit.** With α = 5%, at most 5% of urgent messages skip the dispatcher's queue, with 95% confidence, as long as new messages resemble the calibration data. On the held-out test split Siaga missed 1.8% [1.3%, 2.5%] of urgent messages and 3.5% [2.1%, 5.5%] of requests for help.
- **The cost of the limit.** People read 56.6% of messages instead of all of them, 43.4% fewer.
- **A disaster it has never seen.** Trained and calibrated without the event, Siaga stayed within 5% on 16 of 18 events (pooled miss rate 1.8% [1.5%, 2.1%]), with people reading 65.3% of messages.
- **The data.** 76,484 labelled tweets from 19 disasters (HumAID): 74,604 in the 18 leave-one-event-out events and 1,880 in the lockbox event.

_Sources: `eval/results/in_distribution.json`, `eval/results/loeo.json` and `eval/results/lockbox.json`; brackets are 95% Clopper-Pearson intervals._
<!-- tables:end headline -->

"Urgent" (P0) means three HumAID classes: `requests_or_urgent_needs`, `injured_or_dead_people` and `missing_or_found_people`. The thresholds use the Clopper–Pearson upper bound on the miss rate, scanned from the lowest threshold up and stopped at the first failure, with δ = 5% split between the two scores. An LLM fills in structured fields for queued messages and may move a borderline message up into the queue. It never moves one out, so when the LLM is wrong, slow or down, the limit still holds and only the reading load changes.

## What is real and what is simulated

| Part | Status |
|---|---|
| Messages | Real: 76,484 labelled tweets from 19 disasters of 2016–2019 ([HumAID](https://crisisnlp.qcri.org/humaid_dataset)). The demo replays them in their original order and rhythm (send times come from the tweet ids), sped up. Nothing is read live from social media. |
| Classifier and thresholds | Real, trained and calibrated offline on HumAID. The replay of an event uses the model trained without that event, so what the demo shows is out of sample. |
| Embeddings | Real: `all-MiniLM-L6-v2` (ONNX) inside the Rust server, the same model the training used; scores match Python within 1e-5 on 2,000 messages (`data/parity/final.json`, checked in CI). |
| Running miss rate in the console | Computed from the dataset's labels, shown with the label "dataset label". In production, dispatcher labels and a random 3% audit sample below the line would take their place. |
| LLM extraction and promotion | Real on the hosted demo: free OpenRouter models answer against a JSON schema, and extractions have come back live since the reasoning fix (see [What broke on the hosted instance](#what-broke-on-the-hosted-instance)). The free tier allows 50 requests a day for the whole account, and one replay may use 20 of them. Answers are kept in Postgres by the hash of the text, so a post the model has answered once costs no request in later replays; those cards say "LLM answer cached". When the quota is spent or the provider fails, the LLM badge says so and cards show no LLM fields. The tests use a mock provider. |
| "Simulate LLM down" | A switch in the console that forces the LLM's circuit breaker open, on purpose. |
| LLM-only baseline (B2), Siaga with LLM promotion | Not run: 50 requests a day cannot cover them before the deadline (`eval/results/baselines_status.json`). |
| Recorded run | A real run of the integrated server on `ecuador_earthquake_2016` with the LLM off, saved to `frontend/public/data/recorded-run.ndjson`. The console offers it while the server wakes up or is busy, and labels every card "fallback: recorded run". |
| Load test | Real `oha` runs against the real server and Postgres, on the build machine (not the hosted instance), with generated messages. |
| Place names and incidents | Real offline geocoding against GeoNames `cities15000`; incidents are clusters of queued messages. |
| Cost per 1,000 messages | Not measured. The demo's LLM calls go to free OpenRouter models, and the classifier path makes no paid API calls. |

## Evaluation

The protocol is pre-registered in [`eval/PREREGISTRATION.md`](eval/PREREGISTRATION.md), committed before any model was trained. It fixes the classes, the α grid, δ, the splits, the baselines and the lockbox event, which was drawn with a committed seed and opened once at the end. Baselines run on the same messages: a keyword filter whose word list is in the pre-registration (B1), the classifier with a fixed 0.5 threshold (B3), and Siaga with calibrated thresholds (B4).

<!-- tables:begin eval -->
Missed = share of positives the gate sends to the low-priority summary (false negative rate), with 95% Clopper-Pearson intervals. Read by people = share of all messages sent to the queue. The guarantee covers in-distribution data only; leave-one-event-out shows what happens on a new disaster.

### In-distribution (test split of the 18 non-lockbox events)

| Method | Missed P0 (95% CI) | Missed requests (95% CI) | Read by people | P0 share of queue |
|---|---|---|---|---|
| Keyword filter (B1) | 6.7% [5.6%, 7.9%] | 6.4% [4.5%, 8.9%] | 41.2% | 31.1% |
| Classifier, threshold 0.5 (B3) | 25.2% [23.3%, 27.2%] | 63.9% [59.5%, 68.0%] | 11.9% | 86.0% |
| Siaga, calibrated (B4) at α = 2% | 0.1% [0.0%, 0.4%] | 0.2% [0.0%, 1.1%] | 86.2% | 15.9% |
| Siaga, calibrated (B4) at α = 5% | 1.8% [1.3%, 2.5%] | 3.5% [2.1%, 5.5%] | 56.6% | 23.8% |
| Siaga, calibrated (B4) at α = 10% | 3.1% [2.4%, 4.0%] | 6.1% [4.2%, 8.5%] | 46.5% | 28.6% |

Classifier on the same test split: macro-F1 0.691, accuracy 0.724 (10 HumAID classes, n = 14787).

_Source: `eval/results/in_distribution.json`, commit `42776ee8c615`, generated 2026-12-04T03:49:54Z._

### Leave-one-event-out (18 events, each held out once; lockbox `midwestern_us_floods_2019` excluded)

| Method | Missed P0, pooled (95% CI) | Events above α | Missed requests, pooled (95% CI) | Read by people |
|---|---|---|---|---|
| Keyword filter (B1) | 6.8% [6.3%, 7.3%] | n/a | 6.0% [5.1%, 7.0%] | 41.5% |
| Classifier, threshold 0.5 (B3) | 30.9% [30.0%, 31.8%] | n/a | 71.5% [69.7%, 73.2%] | 10.9% |
| Siaga, calibrated (B4) at α = 2% | 0.4% [0.3%, 0.5%] | 1 of 18 | 0.9% [0.6%, 1.3%] | 85.3% |
| Siaga, calibrated (B4) at α = 5% | 1.8% [1.5%, 2.1%] | 2 of 18 | 2.5% [2.0%, 3.2%] | 65.3% |
| Siaga, calibrated (B4) at α = 10% | 4.8% [4.4%, 5.3%] | 2 of 18 | 6.7% [5.8%, 7.8%] | 47.1% |
| B2 (llm_only) | not run | | | |
| B4 with LLM promotion (siaga_llm) | not run | | | |

_Source: `eval/results/loeo.json`, commit `42776ee8c615`, generated 2026-12-04T03:49:54Z._

B2 (llm_only): not run. A deviation from the pre-registration. The OpenRouter account stays on the free tier, 50 requests a day shared with the live demo; even the pre-registered fallback of 150 messages would need every request from Dec 5 to the deadline (Dec 7). The runner (siaga-eval b2) is built and tested against a mock.
B4 with LLM promotion (siaga_llm): not run. Needs the LLM, like B2.

### Siaga at α = 5%, per held-out event (P0)

| Event | Messages | P0 | Missed P0 (95% CI) | Above α | Read by people |
|---|---|---|---|---|---|
| `california_wildfires_2018` | 7376 | 2204 | 1.9% [1.4%, 2.6%] | no | 67.2% |
| `canada_wildfires_2016` | 2242 | 20 | 0.0% [0.0%, 16.8%] | no | 55.2% |
| `cyclone_idai_2019` | 3933 | 595 | 3.9% [2.5%, 5.7%] | no | 72.9% |
| `ecuador_earthquake_2016` | 1563 | 646 | 0.3% [0.0%, 1.1%] | no | 80.4% |
| `greece_wildfires_2018` | 1515 | 540 | 0.4% [0.0%, 1.3%] | no | 81.8% |
| `hurricane_dorian_2019` | 7613 | 239 | 16.3% [11.9%, 21.6%] | yes | 38.4% |
| `hurricane_florence_2018` | 6264 | 351 | 1.1% [0.3%, 2.9%] | no | 54.7% |
| `hurricane_harvey_2017` | 9112 | 1031 | 1.7% [1.0%, 2.7%] | no | 63.1% |
| `hurricane_irma_2017` | 9399 | 1020 | 0.9% [0.4%, 1.7%] | no | 61.8% |
| `hurricane_maria_2017` | 7278 | 1013 | 0.6% [0.2%, 1.3%] | no | 72.1% |
| `hurricane_matthew_2016` | 1654 | 277 | 0.0% [0.0%, 1.3%] | no | 80.5% |
| `italy_earthquake_aug_2016` | 1201 | 204 | 0.0% [0.0%, 1.8%] | no | 66.1% |
| `kaikoura_earthquake_2016` | 2195 | 129 | 0.0% [0.0%, 2.8%] | no | 54.4% |
| `kerala_floods_2018` | 7984 | 953 | 0.3% [0.1%, 0.9%] | no | 87.0% |
| `maryland_floods_2018` | 742 | 196 | 8.2% [4.7%, 12.9%] | yes | 54.9% |
| `pakistan_earthquake_2019` | 1958 | 420 | 3.6% [2.0%, 5.8%] | no | 67.7% |
| `puebla_mexico_earthquake_2017` | 2015 | 315 | 1.0% [0.2%, 2.8%] | no | 77.4% |
| `srilanka_floods_2017` | 560 | 80 | 1.2% [0.0%, 6.8%] | no | 80.4% |

_Source: `eval/results/loeo.json`, commit `42776ee8c615`, generated 2026-12-04T03:49:54Z._

### Lockbox `midwestern_us_floods_2019` (opened once, protocol commit `4e0b2e773ab9`)

| Method | Missed P0 (95% CI) | Missed requests (95% CI) | Read by people |
|---|---|---|---|
| Keyword filter (B1) | 10.9% [3.6%, 23.6%] | 10.9% [3.6%, 23.6%] | 42.2% |
| Classifier, threshold 0.5 (B3) | 89.1% [76.4%, 96.4%] | 89.1% [76.4%, 96.4%] | 1.8% |
| Siaga, calibrated (B4) at α = 2% | 0.0% [0.0%, 7.7%] | 0.0% [0.0%, 7.7%] | 90.2% |
| Siaga, calibrated (B4) at α = 5% | 2.2% [0.1%, 11.5%] | 2.2% [0.1%, 11.5%] | 55.7% |
| Siaga, calibrated (B4) at α = 10% | 2.2% [0.1%, 11.5%] | 2.2% [0.1%, 11.5%] | 42.9% |

_Source: `eval/results/lockbox.json`, commit `4e0b2e773ab9`, generated 2026-12-04T04:43:48Z._
<!-- tables:end eval -->

Read together: the keyword filter misses more urgent messages than the limit allows and the fixed 0.5 threshold misses a quarter of them; the calibrated thresholds stay under α and pay for it in reading load, which grows as α shrinks. Two of the 18 held-out disasters went over α = 5%. That is the assumption failing on new data, and it is why the console tracks the running miss rate.

### How the numbers get here

The tables above and the claims at the top are written by `cd ml && uv run siaga-eval tables` from `eval/results/*.json` and `loadtest/results/*.json`. `uv run siaga-eval tables --check` (also a test in `ml/tests/test_tables.py`, run by CI) fails when this README differs from what the result files produce. Raw per-event results are in `eval/results/loeo_details.json`.

## Scale

Load tests with `oha` against `POST /v1/messages` (the webhook ingest), three scenarios: steady load, a 10× spike, and the same spike with the LLM simulated down.

<!-- tables:begin load -->
| Scenario | Rate, duration | LLM | Requests | Errors | Latency p50 / p95 / p99 | Distinct messages stored | Decided | Peak queue | Drain |
|---|---|---|---|---|---|---|---|---|---|
| `steady` | 50/s for 300 s | on | 15,000 | 0 | 1.4 / 2.2 / 3.4 ms | 9,892 | 9,892 | 1 | under 1 s |
| `spike_10x` | 500/s for 60 s | on | 30,000 | 0 | 3.1 / 8.6 / 11.9 ms | 19,740 | 19,740 | 12,073 | 83 s |
| `spike_10x_llm_off` | 500/s for 60 s | off | 30,000 | 0 | 1.9 / 4.4 / 7.2 ms | 19,706 | 19,706 | 11,302 | 78 s |

Measured on the build machine, not on the hosted instance: Intel(R) Xeon(R) Processor @ 2.30GHz, 4 vCPUs, 15.71 GB RAM, Linux 6.18.44-fc-v1252. Tool: oha 1.17.0, against `POST /v1/messages`.

_Source: `loadtest/results/{steady,spike_10x,spike_10x_llm_off}.json`, commit `855bce531cc1`._
<!-- tables:end load -->

"Requests" counts every request `oha` sent; it repeats some message bodies, which the server deduplicates, so "Distinct messages stored" is lower. Every stored message got a decision. During a spike, ingest stays fast because it only stores the message and a job in one transaction; the gate works through the backlog afterwards ("Drain"). No OpenRouter key was set on the build machine, so in the "on" runs the LLM path was enabled but sent no requests. The hosted instance (Render free tier, 0.1 CPU) has not been measured.

## Architecture

```mermaid
flowchart LR
  subgraph Sources
    R[Replay of a HumAID event]
    W[Webhook<br/>POST /v1/messages]
    T[Console:<br/>try a message]
  end
  R & W & T --> I[Ingest<br/>dedup, size and rate limits]
  I -->|message + gate job,<br/>one transaction| PG[(Postgres<br/>messages, job queue,<br/>receipts, run log)]
  PG -->|SKIP LOCKED| G[Gate workers<br/>MiniLM embedding,<br/>classifier, thresholds]
  G -->|above the line| Q[Dispatcher queue]
  G -->|below the line| S[Low-priority summary]
  G -->|random 3% below the line| A[Audit lane]
  Q -.->|extract job| L[LLM worker<br/>OpenRouter, breaker, quotas]
  S -.->|borderline only| L
  L -.->|fields; promotion up only| Q
  Q --> C[Geocoding and incidents<br/>GeoNames, clustering]
  PG -->|LISTEN/NOTIFY| E[SSE stream] --> UI[Console<br/>queue, map, α dial,<br/>guarantee panel]
```

Dashed lines are the LLM. It sits outside the decision path: the gate decides queue or summary without it.

| Part | Where | Notes |
|---|---|---|
| API, workers, SSE | `backend/crates/server` (axum, tokio, sqlx) | One binary. Jobs use `FOR UPDATE SKIP LOCKED` with leases, so a crashed worker's job is claimed again; receipts are immutable and inserted idempotently. `/healthz`, `/readyz`, Prometheus `/metrics`, JSON logs with a trace id per message. |
| Gate | `backend/crates/core` | fastembed (ONNX Runtime) on one dedicated thread with micro-batches, logistic regression and softmax, Clopper–Pearson bounds (statrs), audit draw recorded per receipt. |
| LLM | `backend/crates/llm` | OpenRouter with a JSON schema, one repair attempt, circuit breaker, per-minute, per-run and per-day caps counted in Postgres, answers cached by text hash in memory and in Postgres; the message text is treated as data. |
| Geocoding | `backend/crates/geo` | GeoNames `cities15000` in memory; no external API. |
| CLI | `backend/crates/cli` | `siaga-cli embed` (embeddings for training, the same code as the server) and `siaga-cli score` (parity check). |
| Training and evaluation | `ml/` (Python, uv) | scikit-learn, Clopper–Pearson thresholds, leave-one-event-out, baselines, the README tables. |
| Console and landing | `frontend/` (React, Vite, MapLibre GL) | A static site; the console streams one run over SSE. |
| Contracts | `contracts/` | JSON Schemas, OpenAPI and AsyncAPI; every committed data file is validated against them in CI. |

Deployment: the API image is built and tested in GitHub Actions, pushed to GHCR and deployed to Render with a managed Postgres; the landing and console are a static site on Vercel. Steps are in [`.github/DEPLOY.md`](.github/DEPLOY.md).

## What broke on the hosted instance

Three failures appeared only on the hosted instance. Each was reproduced before it was fixed, and each fix has a test.

| What happened | Cause | Fix |
|---|---|---|
| The first live replay spent its 20 LLM calls and no extraction came back usable; the breaker opened four times. | The free models that support structured outputs reason by default. `max_tokens` 512 went to reasoning: HTTP 200, `finish_reason` `length`, empty content. | Requests carry `"reasoning": {"enabled": false}`; the answer is a short JSON object and needs none (`backend/crates/llm`). |
| After the next deploy the API restarted every few minutes. | At 0.1 CPU the gate fell behind a dense replay and claimed full batches of 64 posts. One ONNX run over 64 long posts needed more than the instance's 512 MB, and the kernel killed the server. On restart the replay sent everything the downtime had skipped at once, so the next batch killed it again. | The embedder runs ONNX on at most 16 texts at a time, whatever the batch size (`backend/crates/core`). A replay tick plays at most 2 s of wall time, so a restarted run continues from where it stopped (`backend/crates/server`). The instance runs one gate worker with batches of 16 (`render.yaml`). |
| With the LLM on, a replay's extractions and map incidents stopped ten seconds in, for 51 seconds. Then 134 queued extractions came out within 15 seconds and decisions fell 8 seconds behind. | A replay may make 20 LLM calls, and the limiter lets 15 start in a minute. Calls 16 to 19 waited for the next minute, each holding one of the four extraction workers, so every job behind them waited too, including those that needed no call. | A worker stays with an extraction for one second. A call still waiting then goes on beside the worker, which takes the next job. An extraction's lease is five minutes, so no other worker starts a waiting call a second time (`backend/crates/server`). |

The second failure was reproduced in a cgroup with the instance's limits: killed at 510 MB before the fix, a peak of 310 MB and no kill after it. The third was measured on the hosted instance, on Hurricane Maria at 300×, against the same replay with the LLM off. Measured again on Dec 6 with the fix deployed, on the same replay: while calls 16 to 19 waited for the next minute, 121 other extractions came out, where before the fix none did. The longest pause between two extractions was 12.6 seconds, in a stretch of the event that has no posts for 82 minutes.

Three weaknesses found while testing the hosted demo were closed the same way, each with a test. The LLM's answers lived only in memory, so every wake-up of the free instance spent the daily quota on posts it had already answered; they are now kept in Postgres. A replay faster than the gate ran ahead of it, so decisions arrived later and later; a replay now waits while more than two gate batches are queued, and plays at the gate's pace. And a message typed into the console stood in the queue behind the replay's posts: on Hurricane Maria at 300×, three typed messages waited 4.0 to 5.1 seconds from arrival to decision. A typed message is now decided out of turn, and six more waited 0.3 to 1.1 seconds on the same replay.

## Demo

Open the live URL in a private window. The landing explains the method with the real evaluation data; **Open live console** offers a replay of Hurricane Maria (2017) at 300×, and any other event or speed can be picked in the same form:

1. **Replay.** Messages arrive at their original pace, sped up. Urgent ones fill the queue above the τ line, the rest fold into the summary, and incidents appear on the map.
2. **The α dial.** Moving α from 10% to 2% lowers the line: the queue grows and the share people read goes up. α values the calibration data cannot certify are disabled, with the reason.
3. **Simulate LLM down.** The breaker opens, the badge changes, and the guarantee panel still holds, because the gate never needed the LLM.
4. **Dispatcher actions.** Acknowledge a card, assign it to search and rescue, medical or logistics, or mark its class as wrong. Actions are stored next to the gate's receipt, which never changes.
5. **Try a message.** Type a message of your own under the controls and send it to the gate. It is decided like any other post, with a receipt, and the console says whether it passed the line.

While the server wakes up (about a minute on the free tier), when every replay slot is taken, or when it cannot be reached, **Watch a recorded run** plays the recorded run described above.

## Reproduce

Requirements: GNU make, [uv](https://docs.astral.sh/uv/), [rustup](https://rustup.rs/) (the toolchain is pinned in `backend/rust-toolchain.toml`), Postgres 16 (or Docker for `make db`), and [`oha`](https://github.com/hatoo/oha) for the load test.

```bash
git clone https://github.com/lidxgoesgiri/siaga.git && cd siaga
make eval          # downloads HumAID and the embedding model, trains, calibrates, evaluates, writes the tables
git diff --stat    # what changed against the committed results
```

`make eval` took 73 minutes on a 4-vCPU machine (most of it embedding 76,484 messages on the CPU), with about 220 MB of downloads in `data/raw/` and 400 MB of Python packages. It rewrites the committed result files with a new timestamp and commit; on a clean clone of this repository every number in the tables, the models and the calibration files came out identical, and only those two fields changed. It refuses to run without the pre-registration, and it never opens the lockbox (`uv run siaga-eval lockbox --confirm`, which refuses once `eval/results/lockbox.json` exists).

```bash
cargo install oha --locked --version 1.17.0
make db                                  # Postgres on :5432 (Docker), or point DATABASE_URL at your own
export DATABASE_URL=postgres://siaga:siaga@localhost:5432/siaga
export SIAGA_INGEST_TOKEN=$(openssl rand -hex 16)
SIAGA_RATE_PER_IP=1000000 make api-release &   # the server on :8080; wait until /readyz says ready
make load                                # three scenarios, about 13 minutes; writes loadtest/results/
```

`SIAGA_RATE_PER_IP` lifts the per-client limit (600 requests a minute by default), which would otherwise measure the limiter instead of the pipeline. With `psql` on the path and `DATABASE_URL` set, `make load` also counts the decisions stored, the peak queue and the drain time.

More in [`loadtest/README.md`](loadtest/README.md) and [`ml/README.md`](ml/README.md).

## Limits

- **The guarantee needs similar data.** It holds for messages exchangeable with the calibration set. On new disasters it held for most events but not all (see the per-event table in `eval/results/README_TABLES.md`).
- **English only.** HumAID is English. Indonesian messages are processed but their accuracy is not evaluated.
- **The reading load is high at small α.** At α = 2% people read most messages; that is the price of the limit with this classifier.
- **No LLM results yet.** The LLM-only baseline, LLM promotion, extraction accuracy and the cost per 1,000 messages are not measured.
- **Replay, not live feeds.** There is no ingest from X, WhatsApp or SMS; the webhook accepts any source.
- **Not an emergency service.** A research demo, not connected to any agency. The HumAID licence (CC BY-NC-SA 4.0) makes it non-commercial.
- **Free hosting.** The hosted API runs on a free instance that sleeps when idle and has 0.1 CPU; the load test numbers above come from a larger machine. On it, a dense event at a high speed plays slower than the speed chosen, because the replay waits for the gate.

## Repository layout

| Folder | Contents |
|---|---|
| `backend/` | Rust workspace: API server with SSE, core logic (embedding, classifier, certified gate), LLM and geocoding crates, CLI |
| `frontend/` | React single-page app: the landing page and the operations console |
| `ml/` | Python: training, calibration and evaluation |
| `contracts/` | JSON Schemas, OpenAPI and AsyncAPI specs, fixtures and the data-file validator |
| `data/`, `eval/`, `loadtest/` | Committed result files; each one validates against `contracts/schema-map.json` |
| `infra/` | Docker Compose for a local Postgres |
| `scripts/` | Repository scripts: CI checks, the live smoke test, the uptime check and the run recorder |

Design tokens and rules for both screens are in [DESIGN.md](DESIGN.md).

## Development

Requirements: [rustup](https://rustup.rs/), Node.js 22.22.2 or newer with pnpm 10, [uv](https://docs.astral.sh/uv/), Docker (or a local Postgres 16) and GNU make.

| Command | What it does |
|---|---|
| `make db` | Starts Postgres on port 5432 |
| `make api` | Runs the API on port 8080 (reads `backend/.env` when it exists) |
| `make web` | Runs the frontend dev server, proxying API calls to port 8080 |
| `make test` | Rust, frontend and Python tests |
| `make lint` | rustfmt, clippy, oxlint, `tsc` and ruff |
| `make contracts` | Checks every data file against its schema and both type sets against the schemas |

Install dependencies once with `pnpm install` in `frontend/` and `uv sync` in `ml/`; cargo fetches the Rust crates on first build. Each folder's README has its own commands.

## Credits and licence

The code is under the [MIT License](LICENSE). The files derived from the HumAID dataset (the tweet texts in `data/replay/`, `data/parity/`, `frontend/public/data/` and the result files built from them) stay under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), which allows non-commercial use only. Data, models, fonts and libraries are listed in [CREDITS.md](CREDITS.md).
