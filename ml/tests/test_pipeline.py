"""End to end on a synthetic corpus: fit, calibrate, evaluate, and every output validates."""

from __future__ import annotations

import json
import math

import numpy as np
import pytest

from siaga_ml import evaluate, pipeline, tables
from siaga_ml.humaid import CLASSES, TWITTER_EPOCH_MS, Message

EVENTS = ["alpha_flood_2017", "beta_storm_2018", "gamma_quake_2019"]


@pytest.fixture(scope="module")
def corpus() -> evaluate.Corpus:
    rng = np.random.default_rng(3)
    dim = 12
    centers = rng.normal(size=(len(CLASSES), dim))
    messages, embeddings = {}, {}
    base = 1503900000000
    weights = np.array([8, 6, 8, 5, 3, 10, 10, 6, 8, 6], dtype=float)
    for e_i, event in enumerate(EVENTS):
        msgs, vecs = [], []
        for i in range(1500):
            c = int(rng.choice(len(CLASSES), p=weights / weights.sum()))
            split = "train" if i % 10 < 7 else ("dev" if i % 10 < 9 else "test")
            ms = base + e_i * 10**9 + i * 60_000
            tid = str(((ms - TWITTER_EPOCH_MS) << 22) | i)
            msgs.append(Message(tid, f"msg {i} help" if c == 7 else f"msg {i}", CLASSES[c], split, event))
            v = centers[c] + 0.9 * rng.normal(size=dim)
            vecs.append(v / np.linalg.norm(v))
        messages[event] = msgs
        embeddings[event] = np.array(vecs, dtype=np.float32)
    return evaluate.Corpus(messages, embeddings, "toy-model", "numpy")


def test_fit_writes_valid_model_and_calibration(corpus: evaluate.Corpus, validator) -> None:
    fitted = evaluate.fit(corpus, EVENTS[1:], f"loeo-{EVENTS[0]}", EVENTS[0])
    validator(f"data/models/{fitted.model_id}.json", fitted.model_doc)
    validator(f"data/calibration/{fitted.model_id}.json", fitted.calibration)
    assert fitted.calibration["n_calibration"] == len(fitted.calibration_scores["s0"])

    msgs, x = corpus.messages[EVENTS[0]], corpus.embeddings[EVENTS[0]]
    validator("frontend/public/data/hero-sample.json", pipeline.hero_payload(fitted, EVENTS[0], msgs, x))
    validator(f"data/replay/{EVENTS[0]}.json", pipeline.replay_payload(fitted.model_id, EVENTS[0], msgs))


def test_loeo_results_validate_and_render(corpus: evaluate.Corpus, validator, tmp_path, monkeypatch) -> None:
    tallies: dict = {}
    for held in EVENTS:
        fitted = evaluate.fit(corpus, [e for e in EVENTS if e != held], f"loeo-{held}", held)
        msgs, x = corpus.messages[held], corpus.embeddings[held]
        evaluate.tally(tallies, held, msgs, evaluate.decisions(fitted, msgs, x, (0.02, 0.05, 0.1)))
    rows = evaluate.result_rows(tallies)
    doc = {
        "preregistration_commit": "0123abc",
        "delta": 0.05,
        "alphas": [0.02, 0.05, 0.1],
        "lockbox_event": "delta_fire_2018",
        "events": EVENTS,
        "results": rows,
    }
    validator("eval/results/loeo.json", doc)
    methods = {(r["method"], r["alpha"], r["target"]) for r in rows}
    assert ("siaga", 0.05, "requests") in methods and ("keyword", None, "p0") in methods

    from siaga_ml.provenance import Provenance, write_json

    monkeypatch.setattr(pipeline.paths, "RESULTS_DIR", tmp_path)
    monkeypatch.setattr(tables.paths, "RESULTS_DIR", tmp_path)
    write_json(tmp_path / "loeo.json", doc, Provenance(commit="0123abc", generated_at="2026-12-04T00:00:00Z"))
    write_json(
        tmp_path / "baselines_status.json",
        pipeline.baselines_status(),
        Provenance(commit="0123abc", generated_at="2026-12-04T00:00:00Z"),
    )
    text = tables.write(tmp_path / "T.md")
    assert "Leave-one-event-out (3 events" in text and "not run" in text
    assert "Do not edit by hand" in text


def test_in_distribution_confusion(corpus: evaluate.Corpus) -> None:
    fitted = evaluate.fit(corpus, EVENTS, "final", None)
    msgs, x = corpus.select(EVENTS, ["test"])
    probs, _, _ = fitted.scores(x)
    c = evaluate.confusion([m.label for m in msgs], probs)
    assert sum(map(sum, c["matrix"])) == len(msgs)
    assert 0 < c["macro_f1"] <= 1


def test_check_calibration_recomputes_tau_exactly(corpus: evaluate.Corpus, tmp_path, monkeypatch) -> None:
    from siaga_ml.provenance import Provenance

    monkeypatch.setattr(pipeline.paths, "CALIBRATION_DIR", tmp_path / "cal")
    monkeypatch.setattr(pipeline.paths, "CALIBRATION_SCORES_DIR", tmp_path / "scores")
    monkeypatch.setattr(pipeline.paths, "MODELS_DIR", tmp_path / "models")
    fitted = evaluate.fit(corpus, EVENTS, "final", None)
    pipeline.write_fitted(fitted, Provenance(commit="0123abc", generated_at="2026-12-04T00:00:00Z"))
    assert (tmp_path / "scores" / "final.json").read_text().count("\n") == 1  # compact
    assert pipeline.check_calibration() == []
    path = tmp_path / "cal" / "final.json"
    doc = json.loads(path.read_text())
    entry = next(e for e in doc["entries"] if e["certifiable"])
    committed = dict(entry)

    def problems_with(**change: float) -> list[str]:
        entry.update(committed | change)
        path.write_text(json.dumps(doc))
        return pipeline.check_calibration()

    assert problems_with(tau=math.nextafter(committed["tau"], 1))
    assert problems_with(ucb=committed["ucb"] + 1e-9)
    assert problems_with(ucb=math.nextafter(committed["ucb"], 1)) == []  # as another platform rounds it


def test_status_command_writes_the_status_file_alone(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    from siaga_ml import cli

    monkeypatch.setattr(pipeline.paths, "RESULTS_DIR", tmp_path)
    assert cli.main(["status"]) == 0
    assert [p.name for p in tmp_path.iterdir()] == ["baselines_status.json"]
    doc = json.loads((tmp_path / "baselines_status.json").read_text())
    assert doc["baselines"]["llm_only"] == {"id": "B2", "status": "not_run", "reason": pipeline.B2_NOT_RUN}
    assert doc["baselines"]["siaga_llm"]["status"] == "not_run"


def test_b2_that_cannot_start_records_why(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    from siaga_ml import llm_baseline

    def refuse() -> None:
        raise llm_baseline.NotRun("OPENROUTER_API_KEY is not set, so the LLM-only baseline (B2) was not run.")

    monkeypatch.setattr(pipeline.paths, "RESULTS_DIR", tmp_path)
    monkeypatch.setattr(llm_baseline, "Runner", refuse)
    with pytest.raises(SystemExit) as stop:
        pipeline.run_b2()
    assert stop.value.code == 3
    doc = json.loads((tmp_path / "baselines_status.json").read_text())
    assert doc["baselines"]["llm_only"]["reason"].startswith("OPENROUTER_API_KEY is not set")
