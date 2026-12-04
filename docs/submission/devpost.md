# Devpost text

Paste each section into the matching field of the Devpost form. Every number here is in the README, which is generated from the result files (`eval/results/`, `loadtest/results/`); `scripts/submission-check.sh` fails when a percentage below is missing from the README. If the results change (for example after the LLM baseline runs), update this file from the new README.

**Name:** Siaga

**Tagline (short description):** Disaster-message triage that states how many urgent messages it may miss, and keeps that promise when the LLM goes down.

**Links:** live demo OWNER-TODO(live-url) · video OWNER-TODO(video-url) · code https://github.com/lidxgoesgiri/siaga

---

## Inspiration

When a large disaster hits, a relief post receives messages far faster than volunteers can read them. "Family trapped on the second floor" arrives mixed in with prayers, news links and donation appeals. A keyword filter misses urgent messages that use unexpected words. An LLM on its own can sort them, but nobody can say how many urgent messages it lets slip. We wanted a filter that says, before it is used, how many urgent messages it may miss, and that people can check.

## What it does

Siaga scores every incoming message and decides whether a person has to read it now (the dispatcher's queue) or whether it can wait in a low-priority summary that stays searchable.

The operator chooses α, the share of urgent messages Siaga may miss: 2%, 5% or 10%. Siaga picks its thresholds so that, with 95% confidence, at most α of urgent messages and at most α of requests for help go to the summary, as long as new messages resemble the data the thresholds were calibrated on.

On the HumAID test split, at α = 5%, Siaga missed 1.8% of urgent messages (95% interval 1.3% to 2.5%), and people read 56.6% of all messages instead of all of them. A keyword filter missed 6.7% and a classifier with a fixed 0.5 threshold missed 25.2%.

The live console replays a real disaster from the HumAID dataset at its original pace, sped up. You see the queue fill above a yellow threshold line, incidents appear on a map, and a guarantee panel with the running miss rate. You can turn the α dial and watch the queue grow, assign or acknowledge messages, type your own message, and press "Simulate LLM down": the LLM's breaker opens and the guarantee panel stays the same, because the decision never depended on the LLM.

## How we built it

- **Offline (Python, uv, scikit-learn).** 76,484 labelled tweets from 19 disasters (HumAID). Embeddings with all-MiniLM-L6-v2, a logistic regression, and two thresholds chosen with a Clopper–Pearson upper bound on the miss rate, scanned from the lowest threshold up (in the style of Learn then Test), with δ split between the two. The evaluation protocol, the baselines and a lockbox event were committed before any model was trained.
- **Online (Rust).** One axum service: ingest with deduplication, a Postgres job queue (`FOR UPDATE SKIP LOCKED`, leases, idempotent receipts), gate workers that embed with fastembed (ONNX Runtime) and apply the thresholds, an audit sample below the line, an LLM worker (OpenRouter, JSON schema, circuit breaker, quotas) that may only move messages up, offline geocoding with GeoNames and incident clustering, and a server-sent event stream to the UI. The Rust scores match Python's within 1e-5 on 2,000 messages, checked in CI.
- **UI (React, TypeScript, MapLibre).** A landing page that explains the method with the real evaluation data, and an operations console.
- **Checks.** JSON Schemas for every API message and data file, validated in CI; CI also recomputes every threshold from the committed calibration scores and fails on any difference. The README's tables are generated from the result files and CI fails if they drift. Playwright and axe for the UI, Lighthouse in CI, an `oha` load test, and a smoke test and uptime check against the deployment.

## Challenges we ran into

- **New disasters break the assumption.** The guarantee holds for messages like the calibration data. When each disaster was held out in turn, Siaga stayed within α = 5% on 16 of 18 events; two went over. We report both, and the console shows the running miss rate so a breach can be seen.
- **Keeping the LLM out of the guarantee.** It was tempting to let the LLM demote obvious noise. We allowed promotion only, so a wrong, slow or missing LLM can only add reading work.
- **No LLM key during the build.** The LLM path is built and tested against a mock, but the LLM-only baseline and LLM promotion were not evaluated yet. We marked them "not run" in the results instead of filling them in.
- **Same model in two languages.** Training in Python and serving in Rust only works if both compute the same score, so the parity check runs on every push.

## Accomplishments that we're proud of

- A stated, checkable limit on missed urgent messages, with the evaluation pre-registered and a lockbox event opened once.
- Every number in the README comes from a committed result file, and CI fails when the README drifts from them.
- Under a 10× spike (500 messages per second for a minute, on the build machine), ingest answered with a p95 of 8.6 ms and no errors, and every stored message was decided once the queue drained.
- A demo that keeps working without the LLM, and a recorded run, labelled as such, for when the server is asleep.

## What we learned

- A guarantee is only as good as its assumption, so the honest result is the leave-one-event-out table, not the in-distribution one.
- The price of a smaller α is reading load: at α = 2% people read most messages with this classifier. A better classifier lowers that price without touching the guarantee.
- Writing the protocol down before the first run made later choices easy: there was nothing to tune.

## What's next for Siaga

- Run the LLM-only baseline and LLM promotion, and measure cost per 1,000 messages.
- Recalibrate online from dispatcher labels and the audit sample, with an alarm when the lower bound of the miss rate passes α.
- Evaluate on Indonesian messages, and test a stronger embedding model to lower the reading load.
- Ingest from real channels (SMS gateways, WhatsApp Business, public posts) through the webhook.

## Built with

rust, axum, tokio, sqlx, postgresql, fastembed, onnx-runtime, all-minilm-l6-v2, statrs, openrouter, python, uv, scikit-learn, numpy, react, typescript, vite, tailwindcss, maplibre-gl, motion, gsap, playwright, docker, github-actions, render, humaid, geonames
