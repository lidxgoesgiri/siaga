"""Where things live, relative to the repository root."""

from __future__ import annotations

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
RAW_DIR = REPO_ROOT / "data" / "raw"
HUMAID_DIR = RAW_DIR / "humaid"
EMBED_CACHE = RAW_DIR / "embeddings"
FASTEMBED_CACHE = RAW_DIR / "fastembed"
LLM_CACHE = RAW_DIR / "llm"

DATA_DIR = REPO_ROOT / "data"
STATS_DIR = DATA_DIR / "stats"
MODELS_DIR = DATA_DIR / "models"
CALIBRATION_DIR = DATA_DIR / "calibration"
CALIBRATION_SCORES_DIR = DATA_DIR / "calibration-scores"
REPLAY_DIR = DATA_DIR / "replay"
PARITY_DIR = DATA_DIR / "parity"
EVENTS_FILE = DATA_DIR / "events.json"

EVAL_DIR = REPO_ROOT / "eval"
RESULTS_DIR = EVAL_DIR / "results"
PREREGISTRATION = EVAL_DIR / "PREREGISTRATION.md"

WEB_DATA_DIR = REPO_ROOT / "frontend" / "public" / "data"
