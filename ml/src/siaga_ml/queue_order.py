"""What a dispatcher meets first: the order of the queue, its "Urgent" label and the words of
distress, on the leave-one-event-out events (eval/results/queue_order.json).

Added after the pre-registered runs; the amendments of December 26, 2026 in eval/PREREGISTRATION.md
say so. It reads the committed models and calibrations and changes no earlier result file.
"""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from typing import Any

import numpy as np

from . import calibrate, events, paths, pipeline
from .model import LinearModel
from .provenance import Provenance, write_json

ALPHA = 0.05
# The same number as LIKELY_URGENT in backend/crates/core/src/gate.rs.
LIKELY_URGENT = 0.5
FIRST = (20, 100)
WORD_NET = paths.REPO_ROOT / "backend" / "crates" / "core" / "src" / "net.rs"


def distress_words() -> re.Pattern[str]:
    """The words of distress as the server has them, read from its source so there is one pattern."""
    parts = re.findall(r'^\s*r"(.*)",$', WORD_NET.read_text(encoding="utf-8"), re.M)
    return re.compile("".join(parts))


def read_share(order: np.ndarray, urgent: np.ndarray, share: float) -> float | None:
    """Share of all messages read from the top of `order` until `share` of the urgent ones is met."""
    met = np.cumsum(urgent[order])
    need = np.ceil(share * urgent.sum() - 1e-9)
    if not len(met) or met[-1] < need:
        return None
    return float((np.searchsorted(met, need) + 1) / len(urgent))


def event_row(
    event: str,
    s0: np.ndarray,
    s1: np.ndarray,
    g: np.ndarray,
    urgent: np.ndarray,
    request: np.ndarray,
    ms: np.ndarray,
    distress: np.ndarray,
    first: Sequence[int] = FIRST,
) -> dict[str, Any]:
    """One event once all its messages are in; the arrays have one entry per message, `urgent` and
    `request` as the dataset labels it."""
    passed = g >= 1
    queue = np.flatnonzero(passed | distress)
    later = s1 < LIKELY_URGENT
    orders = {
        # The console's order. By s0 alone the first cards of a flood are news of the death toll.
        "requests_first": queue[np.lexsort((ms[queue], -s0[queue], later[queue]))],
        "most_likely_urgent_first": queue[np.lexsort((ms[queue], -s0[queue]))],
        "oldest_first": queue[np.argsort(ms[queue], kind="stable")],
    }
    label = s0 >= LIKELY_URGENT
    added = distress & ~passed
    return {
        "event": event,
        "n_messages": len(s0),
        "n_urgent": int(urgent.sum()),
        "n_queue": len(queue),
        "n_missed": int((urgent & ~passed).sum()),
        "first": {name: {str(n): float(urgent[o[:n]].mean()) for n in first} for name, o in orders.items()},
        "first_requests": {name: {str(n): float(request[o[:n]].mean()) for n in first} for name, o in orders.items()},
        "read_for_90": read_share(orders["requests_first"], urgent, 0.9),
        # The desk without Siaga: every message, in the order in which it came in.
        "arrival_for_90": read_share(np.argsort(ms, kind="stable"), urgent, 0.9),
        "label": {"n": int(label.sum()), "n_urgent": int((label & urgent).sum())},
        "words": {"n_added": int(added.sum()), "n_added_urgent": int((added & urgent).sum())},
    }


def summary(rows: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Counts pooled over the events; the first cards and the reading as one number per event."""

    def total(*keys: str) -> int:
        return sum(r[keys[0]] if len(keys) == 1 else r[keys[0]][keys[1]] for r in rows)

    def first(key: str) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for name, cards in rows[0][key].items():
            out[name] = {}
            for n in cards:
                shares = {r["event"]: r[key][name][n] for r in rows}
                worst = min(shares, key=shares.__getitem__)
                out[name][n] = {
                    "mean": float(np.mean(list(shares.values()))),
                    "lowest": shares[worst],
                    "lowest_event": worst,
                }
        return out

    reached = [r for r in rows if r["read_for_90"] is not None]
    reads = [r["read_for_90"] for r in reached]
    arrivals = [r["arrival_for_90"] for r in reached]
    return {
        "first": first("first"),
        "first_requests": first("first_requests"),
        "read_for_90": {"median": float(np.median(reads)), "highest": max(reads), "n_events": len(reads)},
        "arrival_for_90": {"median": float(np.median(arrivals)), "lowest": min(arrivals), "n_events": len(arrivals)},
        "queue_share": total("n_queue") / total("n_messages"),
        "label": {
            "precision": total("label", "n_urgent") / total("label", "n"),
            "recall": total("label", "n_urgent") / total("n_urgent"),
            "share": total("label", "n") / total("n_messages"),
        },
        "words": {
            "n_added": total("words", "n_added"),
            "n_added_urgent": total("words", "n_added_urgent"),
            "n_missed_before": total("n_missed"),
            "n_missed_after": total("n_missed") - total("words", "n_added_urgent"),
        },
    }


def run() -> None:
    prov = Provenance.capture(repo=paths.REPO_ROOT)
    corpus = pipeline.load_corpus()
    lockbox = events.draw_lockbox(sorted(corpus.messages))
    words = distress_words()
    rows = []
    for event in sorted(e for e in corpus.messages if e != lockbox):
        msgs = corpus.messages[event]
        model_id = f"loeo-{event}"
        model = LinearModel.from_json(json.loads((paths.MODELS_DIR / f"{model_id}.json").read_text(encoding="utf-8")))
        cal = json.loads((paths.CALIBRATION_DIR / f"{model_id}.json").read_text(encoding="utf-8"))
        _, s0, s1 = model.scores(corpus.embeddings[event])
        rows.append(
            event_row(
                event,
                s0=s0,
                s1=s1,
                g=calibrate.gate(s0, s1, *calibrate.thresholds(cal, ALPHA)),
                urgent=np.array([m.is_p0 for m in msgs]),
                request=np.array([m.is_request for m in msgs]),
                ms=np.array([m.ms for m in msgs]),
                distress=np.array([bool(words.search(m.text)) for m in msgs]),
            )
        )
    payload = {
        "preregistration_commit": pipeline.preregistration_commit(),
        "note": "Added on December 26, 2026, after the pre-registered runs: what a dispatcher meets first. "
        "Each event is scored by the model trained and calibrated without it, once all its messages are in.",
        "alpha": ALPHA,
        "likely_urgent": LIKELY_URGENT,
        "events": [r["event"] for r in rows],
        "summary": summary(rows),
        "per_event": rows,
    }
    write_json(paths.RESULTS_DIR / "queue_order.json", payload, prov)
