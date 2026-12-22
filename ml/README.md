# Siaga ML

Python 3.12+ with [uv](https://docs.astral.sh/uv/). Training, calibration and evaluation for Siaga: HumAID data, sentence embeddings, logistic regression, Clopper–Pearson thresholds and the leave-one-event-out evaluation.

Every number the UI, the README or the submission shows comes from a file this package writes and commits. Each such file:

- starts with `commit`, `generated_at` and `fixture` (use `siaga_ml.provenance.Provenance` and `write_json`, and capture the provenance once per run, before writing anything);
- lives where `contracts/schema-map.json` expects it and validates against that schema;
- is written from a clean tree, because the production check refuses a `-dirty` commit.

Raw downloads go to `data/raw/`, which is never committed.

## Commands

Run them in `ml/`. If uv fails on TLS: `export UV_SYSTEM_CERTS=1; unset UV_NATIVE_TLS`.

| Command | What it does |
|---|---|
| `uv sync` | Creates `.venv` with the locked dependencies |
| `uv run pytest` | Tests (synthetic data only), including a check that every committed data file matches its contract |
| `uv run ruff check . && uv run ruff format --check .` | Lints and formatting (settings in the repo's `ruff.toml`) |
| `uv run siaga-eval` | What `make eval` runs: download (if missing), stats, run, tables |
| `uv run siaga-eval download` | HumAID (`QCRI/HumAID-events`) into `data/raw/humaid/` |
| `uv run siaga-eval stats` | `data/events.json` and `data/stats/<event>.json` |
| `uv run siaga-eval run` | Embeddings (cached in `data/raw/embeddings/`), models, calibration, in-distribution and leave-one-event-out results, hero sample, replay corpora, golden parity scores |
| `uv run siaga-eval tables` | `eval/results/README_TABLES.md` from the result files |
| `uv run siaga-eval check` | Recomputes every tau from `data/calibration-scores/` and fails on any difference |
| `uv run siaga-eval b2` | LLM-only baseline; asks the first provider with a key (`ADAPTION_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`) with `SIAGA_B2_MODEL` or the server's model for it |
| `uv run siaga-eval siaga-llm` | B4 with LLM promotion on B2's sample, with the same provider and the server's model |
| `uv run siaga-eval lockbox --confirm` | Opens the lockbox event once (refuses if `eval/results/lockbox.json` exists) |

The protocol is fixed in `eval/PREREGISTRATION.md`; `run` refuses to start until that file is committed.
Embedding downloads set `HF_HUB_DISABLE_XET=1`, because the Xet transfer host is not reachable from every machine.

## Files written

| Path | Contents |
|---|---|
| `data/models/{final,loeo-<event>}.json` | Classifier weights and the standard scaler; `final` = trained on the 18 non-lockbox events |
| `data/calibration/<model_id>.json` | tau per alpha and score, Clopper-Pearson bounds, histograms |
| `data/calibration-scores/<model_id>.json` | s0 and s1 of every calibration message, so CI can recompute tau exactly |
| `data/parity/final.json` | 2,000 golden scores for the Rust parity test (tolerance 1e-5) |
| `data/replay/<event>.json` | Every labeled message of an event, masked, for the server's replay (model `loeo-<event>`) |
| `eval/results/in_distribution.json`, `loeo.json`, `loeo_details.json`, `baselines_status.json` | Results |
| `frontend/public/data/hero-sample.json` | 400 Hurricane Harvey messages with leave-one-event-out scores at alpha 5% |

`siaga_ml.privacy.mask_phones` is the phone masking rule of `contracts/schemas/data/phone-mask-cases.schema.json`; apply it to every message text before it is written to a committed file.
