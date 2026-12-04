# Siaga ML

Python 3.12+ with [uv](https://docs.astral.sh/uv/). Training, calibration and evaluation for Siaga: HumAID data, sentence embeddings, logistic regression, Clopper–Pearson thresholds and the leave-one-event-out evaluation.

Every number the UI, the README or the submission shows comes from a file this package writes and commits. Each such file:

- starts with `commit`, `generated_at` and `fixture` (use `siaga_ml.provenance.Provenance` and `write_json`, and capture the provenance once per run, before writing anything);
- lives where `contracts/schema-map.json` expects it and validates against that schema;
- is written from a clean tree, because the production check refuses a `-dirty` commit.

Raw downloads go to `data/raw/`, which is never committed.

## Commands

Run them in `ml/`.

| Command | What it does |
|---|---|
| `uv sync` | Creates `.venv` with the locked dependencies |
| `uv run pytest` | Tests, including a check that every committed data file matches its contract |
| `uv run ruff check . && uv run ruff format --check .` | Lints and formatting (settings in the repo's `ruff.toml`) |
| `uv run siaga-eval` | Evaluation entry point behind `make eval` (not implemented yet) |

`siaga_ml.privacy.mask_phones` is the phone masking rule of `contracts/schemas/data/phone-mask-cases.schema.json`; apply it to every message text before it is written to a committed file.
