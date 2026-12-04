# API outage after the deploy

Dec 5, 2026 (WIB). PR #7 (the LLM reasoning fix, `docs/build-log/deploy.md`) was merged at 04:18. The image workflow called the deploy hook at 04:22:15, and the API answered `/healthz` with commit 57b4467 at 04:22:39. From 04:23 it answered 502 (`x-render-routing: no-deploy`), except for a few seconds every few minutes. This work starts from `main` at 57b4467.

## Done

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

## Not done

- **The fix is not live.** It needs the merge; the image workflow then deploys it. Before that, the owner can set the two variables by hand in Render (Environment). The owner was asked to.
- **The live LLM check** after the reasoning fix: the account's 50 requests for Dec 4 (UTC) were spent until 07:00 WIB on Dec 5, and then the API was down. It is repeated once the API stays up.
- **The live database's backlog** (about 1,700 gate jobs and 1,360 cluster jobs) is worked off by the fixed server. Until it is, new runs wait behind it, because jobs are claimed oldest first across runs.
- **A dense event at a high speed still outruns the free instance.** The gate falls behind and the console shows decisions late; nothing slows the replay to the gate's pace.
- **A job whose worker died is taken again without limit**: the claim does not look at `attempts`, so a batch that killed the process every time would keep doing so. Not changed: with bounded ONNX runs no batch was found that does.
- **The load test** (`loadtest/results/`) ran before this change; its numbers were not measured again.

## Decisions

- **Bound the ONNX run in the embedder**, not only the gate's batch in `render.yaml`. A smaller `SIAGA_GATE_BATCH` also bounds it, but only where it is set; the code's bound holds everywhere.
- **16 texts per ONNX run**: in the reproduction, gate batches of 16 peaked at 311 MB, against 510 MB and a kill with 64.
- **A replay does not make up downtime.** The module already said that a replay continues from the stored position after a crash; the position was kept, but the clock then jumped by the downtime times the speed. 2 s is eight ticks, so a normal tick does not reach it.
- **One gate worker on Render**: there is one embedding thread, so a second worker adds no throughput at 0.1 CPU.
