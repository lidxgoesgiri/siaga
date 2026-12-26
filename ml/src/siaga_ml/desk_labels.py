"""How many labels a model of a desk's own needs, next to the published one
(eval/results/desk_labels.json).

Added after the pre-registered runs and not pre-registered. Each model is trained and calibrated the
way `siaga-eval desk` does it, on 500 to 2,000 messages: the first ones of a disaster, whose rest it
then sorts, or some of the other disasters. The lockbox event stays out.
"""

from __future__ import annotations

import json
import random
from collections.abc import Callable, Sequence
from typing import Any

import numpy as np

from . import calibrate, desk, events, paths, pipeline
from .evaluate import Corpus
from .model import LinearModel
from .provenance import Provenance, write_json
from .queue_order import LIKELY_URGENT, read_share

COUNTS = (500, 1000, 2000)
SPLITS = 5
# Fewest messages that have to be left to sort once a desk has labelled the first ones.
LEFT = 500

Sorter = tuple[LinearModel, dict[str, Any]]


def outcome(sorter: Sorter, x: np.ndarray, urgent: np.ndarray, ms: np.ndarray) -> dict[str, Any]:
    """Reading in the console's order, and what every limit that is certified lets through."""
    model, calibration = sorter
    _, s0, s1 = model.scores(x)
    lines = {}
    for alpha in calibrate.ALPHAS:
        tau0, tau1 = calibrate.thresholds(calibration, alpha)
        if tau0 is not None:
            passed = calibrate.gate(s0, s1, tau0, tau1) >= 1
            missed = float((urgent & ~passed).sum() / urgent.sum())
            lines[f"{alpha:g}"] = {"read_share": float(passed.mean()), "missed": missed}
    order = np.lexsort((ms, -s0, s1 < LIKELY_URGENT))
    return {"read_for_90": read_share(order, urgent, 0.9), "lines": lines}


def summary(rows: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Medians over the trials of a desk's own models and over the events for the published ones; those
    of a line over the models whose calibration certifies it."""
    own, published = [o for r in rows for o in r["own"]], [r["published"] for r in rows]

    def median(values: list[float]) -> float | None:
        return float(np.median(values)) if values else None

    def lines(outcomes: list[dict[str, Any]]) -> dict[str, Any]:
        out = {}
        for alpha in calibrate.ALPHAS:
            held = [o["lines"][f"{alpha:g}"] for o in outcomes if f"{alpha:g}" in o["lines"]]
            out[f"{alpha:g}"] = {
                "n_certified": len(held),
                "read_share": median([h["read_share"] for h in held]),
                "missed": median([h["missed"] for h in held]),
                "n_over": sum(h["missed"] > alpha for h in held),
            }
        return out

    return {
        "n_events": len(rows),
        "n_trials": len(own),
        "read_for_90": {
            "own": median([o["read_for_90"] for o in own]),
            "published": median([o["read_for_90"] for o in published]),
            "arrival": median([r["arrival_for_90"] for r in rows]),
        },
        "own_lines": lines(own),
        "published_lines": lines(published),
    }


def measure(
    corpus: Corpus,
    names: Sequence[str],
    published: Callable[[str], Sorter],
    counts: Sequence[int] = COUNTS,
    splits: int = SPLITS,
    left: int = LEFT,
) -> list[dict[str, Any]]:
    """One row per source of the labels and number of them, with one trial per event and random
    split. `published(event)` is the model that has not seen the event."""
    by_time = {}
    for event in names:
        messages = corpus.messages[event]
        order = np.argsort([m.ms for m in messages], kind="stable")
        by_time[event] = ([messages[i] for i in order], corpus.embeddings[event][order])

    def event_row(event: str, first: bool, n: int) -> dict[str, Any] | None:
        messages, x = by_time[event]
        if first:
            if len(messages) < n + left:
                return None
            pool, x_pool, messages, x = messages[:n], x[:n], messages[n:], x[n:]
        else:
            others = [by_time[e] for e in names if e != event]
            pool, x_pool = [m for rows, _ in others for m in rows], np.concatenate([v for _, v in others])
        urgent = np.array([m.is_p0 for m in messages])
        ms = np.array([m.ms for m in messages])

        def own(split: int) -> dict[str, Any]:
            pick = random.Random(split).sample(range(len(pool)), n)
            fitted = desk.fit(desk.halves([pool[i] for i in pick], split), x_pool[pick])
            return outcome((fitted.model, fitted.calibration), x, urgent, ms)

        return {
            "event": event,
            "n_sorted": len(messages),
            "n_urgent": int(urgent.sum()),
            "arrival_for_90": read_share(np.arange(len(messages)), urgent, 0.9),
            "published": outcome(published(event), x, urgent, ms),
            "own": [own(split) for split in range(splits)],
        }

    out = []
    for labelled, first in (("first_messages", True), ("other_disasters", False)):
        for n in counts:
            rows = [r for event in names if (r := event_row(event, first, n))]
            out.append({"labelled": labelled, "labels": n} | summary(rows) | {"events": rows})
    return out


def run() -> None:
    prov = Provenance.capture(repo=paths.REPO_ROOT)
    corpus = pipeline.load_corpus()
    lockbox = events.draw_lockbox(sorted(corpus.messages))

    def published(event: str) -> Sorter:
        name = f"loeo-{event}.json"
        model = json.loads((paths.MODELS_DIR / name).read_text(encoding="utf-8"))
        return LinearModel.from_json(model), json.loads((paths.CALIBRATION_DIR / name).read_text(encoding="utf-8"))

    payload = {
        "note": "Exploratory: added on December 27, 2026, after the pre-registered runs, and not pre-registered. "
        "Models trained and calibrated on few messages, as `siaga-eval desk` does it, next to the published model "
        "that has not seen the event. A trial is one event with one random split of the labels.",
        "splits": SPLITS,
        "rows": measure(corpus, sorted(e for e in corpus.messages if e != lockbox), published),
    }
    write_json(paths.RESULTS_DIR / "desk_labels.json", payload, prov, compact=True)
