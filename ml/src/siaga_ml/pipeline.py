"""The full evaluation run behind `make eval`, and the files it writes.

Every file is written with one provenance captured at the start, so all of them name the same
commit. Run from a clean tree to get files the production check accepts.
"""

from __future__ import annotations

import json
import math
import random
import subprocess
import sys
from collections.abc import Sequence
from typing import Any

import numpy as np

from . import calibrate, evaluate, events, humaid, paths
from .embed import MODEL as EMBED_MODEL
from .embed import Embedder, cached_embeddings, runtime
from .provenance import Provenance, write_json
from .stats import event_stats

HERO_EVENT = "hurricane_harvey_2017"
HERO_ALPHA = 0.05
HERO_SIZE = 400
HERO_SEED = 20261204
GOLDEN_SIZE = 2000
GOLDEN_SEED = 20261204
GOLDEN_TOLERANCE = 1e-5


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def git(*args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(paths.REPO_ROOT), *args], check=True, capture_output=True, text=True
    ).stdout.strip()


def preregistration_commit() -> str | None:
    """The commit that added eval/PREREGISTRATION.md, or None when it is not committed."""
    rel = paths.PREREGISTRATION.relative_to(paths.REPO_ROOT).as_posix()
    out = git("log", "--diff-filter=A", "--format=%H", "--", rel)
    return out.splitlines()[-1] if out else None


def load_corpus(log_fn=log) -> evaluate.Corpus:
    all_msgs = humaid.load_all()
    if not all_msgs:
        raise SystemExit("No HumAID data in data/raw/humaid; run `uv run siaga-eval download` first.")
    embedder: Embedder | None = None
    embeddings = {}
    for event, msgs in all_msgs.items():
        try:
            embeddings[event] = cached_embeddings(event, msgs)
        except Exception:
            embedder = embedder or Embedder()
            embeddings[event] = cached_embeddings(event, msgs, embedder)
        log_fn(f"embedded {event}: {embeddings[event].shape}")
    return evaluate.Corpus(all_msgs, embeddings, EMBED_MODEL, runtime())


def write_stats(prov: Provenance) -> None:
    all_msgs = humaid.load_all()
    lockbox = events.draw_lockbox(list(all_msgs))
    write_json(paths.EVENTS_FILE, events.catalog_payload(list(all_msgs), lockbox), prov)
    for event, msgs in all_msgs.items():
        write_json(paths.STATS_DIR / f"{event}.json", event_stats(event, msgs), prov)
    log(f"wrote data/events.json and {len(all_msgs)} stats files (lockbox: {lockbox})")


def write_fitted(fitted: evaluate.Fitted, prov: Provenance) -> None:
    write_json(paths.MODELS_DIR / f"{fitted.model_id}.json", fitted.model_doc, prov)
    write_json(paths.CALIBRATION_DIR / f"{fitted.model_id}.json", fitted.calibration, prov)
    write_json(paths.CALIBRATION_SCORES_DIR / f"{fitted.model_id}.json", fitted.calibration_scores, prov, compact=True)


def relative_t(msgs: Sequence[humaid.Message]) -> tuple[int, list[float]]:
    start = min(m.ms for m in msgs)
    return start, [(m.ms - start) / 1000 for m in msgs]


def hero_payload(fitted: evaluate.Fitted, event: str, msgs: list[humaid.Message], x: np.ndarray) -> dict[str, Any]:
    _, ts = relative_t(msgs)
    idx = sorted(random.Random(HERO_SEED).sample(range(len(msgs)), min(HERO_SIZE, len(msgs))))
    idx.sort(key=lambda i: (msgs[i].ms, msgs[i].id))
    _, s0, s1 = fitted.scores(x[idx])
    tau0, tau1 = calibrate.thresholds(fitted.calibration, HERO_ALPHA)
    g = calibrate.gate(s0, s1, tau0, tau1)
    out = []
    for j, i in enumerate(idx):
        m = msgs[i]
        out.append(
            {
                "id": m.id,
                "text": m.text,
                "s0": float(s0[j]),
                "s1": float(s1[j]),
                "g": float(g[j]),
                "passed": bool(g[j] >= 1),
                "is_p0": m.is_p0,
                "label": m.label,
                "t": ts[i],
            }
        )
    return {
        "event": event,
        "event_name": events.name(event),
        "model_id": fitted.model_id,
        "alpha": HERO_ALPHA,
        "tau0": tau0,
        "tau1": tau1,
        "messages": out,
    }


def replay_payload(fitted_id: str, event: str, msgs: list[humaid.Message]) -> dict[str, Any]:
    start, _ = relative_t(msgs)
    ordered = sorted(msgs, key=lambda m: (m.ms, m.id))
    return {
        "event": event,
        "event_name": events.name(event),
        "model_id": fitted_id,
        "start_at": humaid.iso_ms(start),
        "messages": [
            {
                "id": m.id,
                "text": m.text,
                "t": (m.ms - start) / 1000,
                "label": m.label,
                "is_p0": m.is_p0,
                "split": m.split,
            }
            for m in ordered
        ],
    }


def golden_payload(fitted: evaluate.Fitted, corpus: evaluate.Corpus, eval_events: list[str]) -> dict[str, Any]:
    """2,000 fixed test messages re-embedded from their (masked) text and scored by the final model."""
    msgs, _ = corpus.select(eval_events, ["test"])
    chosen = sorted(random.Random(GOLDEN_SEED).sample(range(len(msgs)), GOLDEN_SIZE))
    picked = [msgs[i] for i in chosen]
    x = Embedder().embed([m.text for m in picked])
    probs, s0, s1 = fitted.scores(x)
    return {
        "model_id": fitted.model_id,
        "model_version": fitted.model_doc["version"],
        "tolerance": GOLDEN_TOLERANCE,
        "messages": [
            {
                "id": m.id,
                "text": m.text,
                "s0": float(s0[j]),
                "s1": float(s1[j]),
                "probs": [float(p) for p in probs[j]],
                "embedding_head": [float(v) for v in x[j, :8]],
            }
            for j, m in enumerate(picked)
        ],
    }


def run(*, allow_unregistered: bool = False, replay_events: Sequence[str] | None = None) -> None:
    prov = Provenance.capture(repo=paths.REPO_ROOT)
    if not prov.production_ready:
        log(f"warning: tree is dirty ({prov.commit}); files will fail the production check")
    prereg = preregistration_commit()
    if prereg is None and not allow_unregistered:
        raise SystemExit("eval/PREREGISTRATION.md is not committed; commit it before any evaluation run.")
    prereg = prereg or prov.commit

    corpus = load_corpus()
    all_events = sorted(corpus.messages)
    lockbox = events.draw_lockbox(all_events)
    eval_events = [e for e in all_events if e != lockbox]
    alphas = calibrate.ALPHAS
    log(f"lockbox {lockbox}; {len(eval_events)} events in leave-one-event-out")

    # In-distribution: the final model.
    final = evaluate.fit(corpus, eval_events, "final", None)
    write_fitted(final, prov)
    test_msgs, x_test = corpus.select(eval_events, ["test"])
    probs, _, _ = final.scores(x_test)
    tallies_in: dict = {}
    for event in eval_events:
        msgs, x = corpus.select([event], ["test"])
        evaluate.tally(tallies_in, event, msgs, evaluate.decisions(final, msgs, x, alphas))
    in_dist = {
        "preregistration_commit": prereg,
        "protocol": "train: train split of the events below; calibrate: their dev split; test: their test split",
        "model_id": "final",
        "lockbox_event": lockbox,
        "events": eval_events,
        "delta": calibrate.DELTA,
        "alphas": list(alphas),
        "calibration": evaluate.fold_certifiability(final),
        "classification": evaluate.confusion([m.label for m in test_msgs], probs),
        "results": evaluate.result_rows(tallies_in),
        "precision": evaluate.precision_rows(tallies_in),
    }
    write_json(paths.RESULTS_DIR / "in_distribution.json", in_dist, prov)
    log("in-distribution done")

    # Leave-one-event-out.
    tallies: dict = {}
    folds = []
    hero_written = False
    for held in eval_events:
        train_events = [e for e in eval_events if e != held]
        fitted = evaluate.fit(corpus, train_events, f"loeo-{held}", held)
        write_fitted(fitted, prov)
        msgs = corpus.messages[held]
        x = corpus.embeddings[held]
        decided = evaluate.decisions(fitted, msgs, x, alphas)
        evaluate.tally(tallies, held, msgs, decided)
        folds.append({"event": held, "calibration": evaluate.fold_certifiability(fitted)})
        if held == HERO_EVENT:
            write_json(paths.WEB_DATA_DIR / "hero-sample.json", hero_payload(fitted, held, msgs, x), prov)
            hero_written = True
        if replay_events is None or held in replay_events:
            write_json(
                paths.REPLAY_DIR / f"{held}.json", replay_payload(fitted.model_id, held, msgs), prov, compact=True
            )
        log(f"fold {held} done")
    if not hero_written:
        log(f"warning: hero event {HERO_EVENT} is not a leave-one-event-out event; no hero sample")

    loeo = {
        "preregistration_commit": prereg,
        "delta": calibrate.DELTA,
        "alphas": list(alphas),
        "lockbox_event": lockbox,
        "events": eval_events,
        "results": evaluate.result_rows(tallies),
    }
    write_json(paths.RESULTS_DIR / "loeo.json", loeo, prov)
    details = {
        "preregistration_commit": prereg,
        "note": "Supplement to loeo.json: precision of the queue and per-fold certifiability.",
        "precision": evaluate.precision_rows(tallies),
        "folds": folds,
    }
    write_json(paths.RESULTS_DIR / "loeo_details.json", details, prov)
    write_json(paths.PARITY_DIR / "final.json", golden_payload(final, corpus, eval_events), prov)
    write_json(paths.RESULTS_DIR / "baselines_status.json", baselines_status(), prov)
    log("leave-one-event-out done")


def write_baselines_status() -> None:
    """Writes eval/results/baselines_status.json alone: which baselines ran, and why the others did not."""
    prov = Provenance.capture(repo=paths.REPO_ROOT)
    write_json(paths.RESULTS_DIR / "baselines_status.json", baselines_status(), prov)


# Why B2 was not run, when its runner was not started at all.
B2_NOT_RUN = (
    "A deviation from the pre-registration, until it runs. On OpenRouter's free tier (50 requests a day, shared "
    "with the live demo) even the pre-registered fallback of 150 messages takes three days of the whole quota, so "
    "the runner (siaga-eval b2) can also ask a model hosted by Adaption, Gemini or Groq. It is tested against a mock "
    "and records calls, tokens and cost."
)


# Why B4 with LLM promotion was not run, when eval/results/siaga_llm.json is absent.
SIAGA_LLM_NOT_RUN = (
    "Needs the LLM, like B2: on B2's 500-message sample it asks the model about every message in the "
    "doubt band (0.8 <= g < 1). The runner (siaga-eval siaga-llm) is built and tested against a mock."
)


def baselines_status(b2_reason: str = B2_NOT_RUN, siaga_llm_reason: str = SIAGA_LLM_NOT_RUN) -> dict[str, Any]:
    """Which baselines ran. The reasons say why B2 or B4 with LLM promotion did not, when
    eval/results/llm_only.json or eval/results/siaga_llm.json is absent."""
    llm = paths.RESULTS_DIR / "llm_only.json"
    b2: dict[str, Any]
    if llm.exists():
        b2 = {"status": "run", "file": "eval/results/llm_only.json"}
    else:
        b2 = {"status": "not_run", "reason": b2_reason}
    promotion: dict[str, Any]
    if (paths.RESULTS_DIR / "siaga_llm.json").exists():
        promotion = {"status": "run", "file": "eval/results/siaga_llm.json"}
    else:
        promotion = {"status": "not_run", "reason": siaga_llm_reason}
    return {
        "baselines": {
            "keyword": {"id": "B1", "status": "run", "file": "eval/results/loeo.json"},
            "llm_only": {"id": "B2"} | b2,
            "threshold_0_5": {"id": "B3", "status": "run", "file": "eval/results/loeo.json"},
            "siaga": {"id": "B4", "status": "run", "file": "eval/results/loeo.json"},
            "siaga_llm": {"id": "B4 with LLM promotion"} | promotion,
        }
    }


def run_lockbox(*, confirm: bool) -> None:
    out = paths.RESULTS_DIR / "lockbox.json"
    if out.exists():
        raise SystemExit("eval/results/lockbox.json exists: the lockbox has been opened already.")
    if not confirm:
        raise SystemExit("Opening the lockbox happens once, after the protocol is final: pass --confirm.")
    prov = Provenance.capture(repo=paths.REPO_ROOT)
    prereg = preregistration_commit()
    if prereg is None:
        raise SystemExit("eval/PREREGISTRATION.md is not committed.")
    corpus = load_corpus()
    all_events = sorted(corpus.messages)
    lockbox = events.draw_lockbox(all_events)
    eval_events = [e for e in all_events if e != lockbox]
    final = evaluate.fit(corpus, eval_events, "final", None)
    stored = json.loads((paths.MODELS_DIR / "final.json").read_text(encoding="utf-8"))
    if stored["version"] != final.model_doc["version"]:
        log("warning: refitted final model differs from data/models/final.json; using the refit")
    msgs = corpus.messages[lockbox]
    tallies: dict = {}
    evaluate.tally(
        tallies, lockbox, msgs, evaluate.decisions(final, msgs, corpus.embeddings[lockbox], calibrate.ALPHAS)
    )
    payload = {
        "preregistration_commit": prereg,
        "protocol_commit": prov.commit,
        "protocol": "final model (train: train split of the 18 other events; calibrate: their dev split) "
        "tested on every message of the lockbox event, once",
        "lockbox_event": lockbox,
        "model_id": "final",
        "model_version": final.model_doc["version"],
        "results": evaluate.result_rows(tallies),
        "precision": evaluate.precision_rows(tallies),
    }
    write_json(out, payload, prov)
    write_json(paths.REPLAY_DIR / f"{lockbox}.json", replay_payload("final", lockbox, msgs), prov, compact=True)
    log(f"lockbox {lockbox} opened; wrote {out}")


def same_entry(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """Equal, except for the last bits of the bound: they depend on the platform's math library."""
    bounds = a["ucb"], b["ucb"]
    close = None not in bounds and math.isclose(*bounds, abs_tol=1e-12)
    return a == b or (close and a | {"ucb": None} == b | {"ucb": None})


def check_calibration() -> list[str]:
    """Recompute every calibration file from its committed scores; return mismatches."""
    problems = []
    for path in sorted(paths.CALIBRATION_SCORES_DIR.glob("*.json")):
        scores = json.loads(path.read_text(encoding="utf-8"))
        cal_path = paths.CALIBRATION_DIR / path.name
        cal = json.loads(cal_path.read_text(encoding="utf-8"))
        labels = scores["labels"]
        redo = calibrate.calibration_payload(
            model_id=cal["model_id"],
            version=cal["version"],
            calibrated_on=cal["calibrated_on"],
            s0=np.array(scores["s0"]),
            s1=np.array(scores["s1"]),
            is_p0=np.array([lbl in humaid.P0_CLASSES for lbl in labels]),
            is_request=np.array([lbl == humaid.REQUESTS_CLASS for lbl in labels]),
            alphas=tuple(cal["alphas"]),
            delta=cal["delta"],
        )
        if len(redo["entries"]) != len(cal["entries"]) or not all(map(same_entry, redo["entries"], cal["entries"])):
            problems.append(f"{cal_path.name}: entries differ when recomputed from {path.name}")
    return problems


def run_b2() -> None:
    from . import llm_baseline

    prov = Provenance.capture(repo=paths.REPO_ROOT)
    try:
        runner = llm_baseline.Runner()
    except llm_baseline.NotRun as exc:
        log(str(exc))
        write_json(paths.RESULTS_DIR / "baselines_status.json", baselines_status(str(exc)), prov)
        raise SystemExit(3) from exc
    all_msgs = humaid.load_all()
    lockbox = events.draw_lockbox(list(all_msgs))
    pool = [m for e, msgs in all_msgs.items() if e != lockbox for m in msgs]
    sample = llm_baseline.stratified_sample(pool)
    predictions = runner.run(sample)
    from datetime import UTC, datetime

    payload = {
        "preregistration_commit": preregistration_commit(),
        "method": "llm_only",
        "provider": runner.provider.name,
        "model": runner.model,
        # What the costs and prices are counted in: USD, or Adaption's credits.
        "currency": runner.provider.currency,
        # Per million input and output tokens; null when the provider reports each cost (OpenRouter).
        "price_per_million_tokens": runner.price,
        "run_date": datetime.now(UTC).date().isoformat(),
        "sample": {"size": len(sample), "seed": llm_baseline.SAMPLE_SEED, "design": "proportional, event x P0"},
        "summary": llm_baseline.summary(predictions),
        "predictions": [p.__dict__ for p in predictions],
    }
    write_json(paths.RESULTS_DIR / "llm_only.json", payload, prov)
    write_json(paths.RESULTS_DIR / "baselines_status.json", baselines_status(), prov)


def score_sample(sample: list[humaid.Message]) -> tuple[Any, dict[str, dict[str, Any]]]:
    """Each sample message scored by the model trained without its event, and the fold
    calibrations: what the server does when it replays that event."""
    from . import embed, llm_promotion
    from .model import LinearModel

    s0 = np.zeros(len(sample))
    s1 = np.zeros(len(sample))
    calibrations: dict[str, dict[str, Any]] = {}
    embedder = embed.Embedder()
    for event in sorted({m.event for m in sample}):
        idx = [i for i, m in enumerate(sample) if m.event == event]
        model = json.loads((paths.MODELS_DIR / f"loeo-{event}.json").read_text(encoding="utf-8"))
        cal = json.loads((paths.CALIBRATION_DIR / f"loeo-{event}.json").read_text(encoding="utf-8"))
        msgs = [sample[i] for i in idx]
        x = embed.cached_embeddings(f"sample-{event}", msgs, embedder)
        _, a, b = LinearModel.from_json(model).scores(x)
        s0[idx], s1[idx] = a, b
        calibrations[event] = cal
    scored = llm_promotion.Scored(sample, s0, s1)
    llm_promotion.gate_values(scored, calibrations, calibrate.ALPHAS)
    return scored, calibrations


def run_siaga_llm() -> None:
    """B4 with LLM promotion on B2's sample: eval/results/siaga_llm.json."""
    from . import llm_baseline, llm_promotion

    prov = Provenance.capture(repo=paths.REPO_ROOT)
    try:
        runner = llm_promotion.PromotionRunner()
    except llm_baseline.NotRun as exc:
        log(str(exc))
        write_json(paths.RESULTS_DIR / "baselines_status.json", baselines_status(siaga_llm_reason=str(exc)), prov)
        raise SystemExit(3) from exc
    all_msgs = humaid.load_all()
    if not all_msgs:
        raise SystemExit("No HumAID data in data/raw/humaid; run `uv run siaga-eval download` first.")
    lockbox = events.draw_lockbox(list(all_msgs))
    pool = [m for e, msgs in all_msgs.items() if e != lockbox for m in msgs]
    sample = llm_baseline.stratified_sample(pool)
    scored, _ = score_sample(sample)
    comparisons = llm_promotion.run(runner, scored, calibrate.ALPHAS)
    from datetime import UTC, datetime

    payload = {
        "preregistration_commit": preregistration_commit(),
        "method": "siaga_llm",
        "provider": runner.provider.name,
        "model": runner.model,
        # What the costs and prices are counted in: USD, or Adaption's credits.
        "currency": runner.provider.currency,
        # Per million input and output tokens; null when the provider reports each cost (OpenRouter).
        "price_per_million_tokens": runner.price,
        "run_date": datetime.now(UTC).date().isoformat(),
        "sample": {"size": len(sample), "seed": llm_baseline.SAMPLE_SEED, "design": "proportional, event x P0"},
        "doubt_band": llm_promotion.DOUBT_BAND,
        "prompt": "backend/crates/llm/src/schema.rs (SYSTEM_PROMPT, answer_schema)",
        "results": comparisons,
    }
    write_json(paths.RESULTS_DIR / "siaga_llm.json", payload, prov)
    write_json(paths.RESULTS_DIR / "baselines_status.json", baselines_status(), prov)


COMPACT_DIRS = (paths.REPLAY_DIR, paths.CALIBRATION_SCORES_DIR)


def compact_large_files() -> int:
    """Rewrites replay corpora and calibration scores on one line; the content is unchanged."""
    n = 0
    for folder in COMPACT_DIRS:
        for path in sorted(folder.glob("*.json")):
            doc = json.loads(path.read_text(encoding="utf-8"))
            text = json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n"
            if path.read_text(encoding="utf-8") != text:
                path.write_text(text, encoding="utf-8")
                n += 1
    return n
