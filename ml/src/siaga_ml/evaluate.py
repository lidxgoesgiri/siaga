"""Training, calibration and the three evaluation protocols of eval/PREREGISTRATION.md.

- In-distribution: train on the train split of every non-lockbox event, calibrate on their dev
  split, test on their test split (model `final`).
- Leave-one-event-out: for each non-lockbox event e, train on the train split of the other events,
  calibrate on their dev split, test on every message of e (model `loeo-<e>`).
- Lockbox: the `final` model on every message of the lockbox event, run once.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from . import baselines, calibrate, metrics
from .humaid import CLASSES, Message
from .model import LinearModel, model_payload, train

Log = Callable[[str], None]


@dataclass
class Corpus:
    """Messages and their embeddings, per event, in the same order."""

    messages: dict[str, list[Message]]
    embeddings: dict[str, np.ndarray]
    embedding_model: str
    runtime: str

    def select(self, events: Sequence[str], splits: Sequence[str]) -> tuple[list[Message], np.ndarray]:
        msgs: list[Message] = []
        vecs: list[np.ndarray] = []
        for event in events:
            mask = np.array([m.split in splits for m in self.messages[event]], dtype=bool)
            msgs.extend(m for m, keep in zip(self.messages[event], mask, strict=True) if keep)
            vecs.append(self.embeddings[event][mask])
        return msgs, np.concatenate(vecs) if vecs else np.zeros((0, 0), dtype=np.float32)


@dataclass
class Fitted:
    model_id: str
    model: LinearModel
    model_doc: dict[str, Any]
    calibration: dict[str, Any]
    calibration_scores: dict[str, Any]
    trained_on: list[str]
    held_out: str | None

    def scores(self, x: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        return self.model.scores(x)


def content_version(obj: Any) -> str:
    blob = json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(blob).hexdigest()[:12]


def fit(corpus: Corpus, train_events: Sequence[str], model_id: str, held_out: str | None) -> Fitted:
    train_msgs, x_train = corpus.select(train_events, ["train"])
    model = train(x_train, [m.label for m in train_msgs])
    doc = model_payload(
        model,
        model_id=model_id,
        version="pending",
        embedding_model=corpus.embedding_model,
        runtime=corpus.runtime,
        trained_on=list(train_events),
        held_out=held_out,
        extra={"n_train": len(train_msgs)},
    )
    doc["version"] = content_version({k: doc[k] for k in ("coef", "intercept", "scaler", "classes")})

    cal_msgs, x_cal = corpus.select(train_events, ["dev"])
    _, s0, s1 = model.scores(x_cal)
    is_p0 = np.array([m.is_p0 for m in cal_msgs])
    is_req = np.array([m.is_request for m in cal_msgs])
    cal = calibrate.calibration_payload(
        model_id=model_id,
        version="pending",
        calibrated_on=list(train_events),
        s0=s0,
        s1=s1,
        is_p0=is_p0,
        is_request=is_req,
    )
    cal["version"] = content_version({"model": doc["version"], "entries": cal["entries"], "delta": cal["delta"]})
    cal_scores = {
        "model_id": model_id,
        "model_version": doc["version"],
        "calibration_version": cal["version"],
        "note": "Scores of every calibration message (dev split of calibrated_on); recomputing tau from these "
        "with siaga_ml.calibrate must give the calibration file exactly.",
        "ids": [m.id for m in cal_msgs],
        "labels": [m.label for m in cal_msgs],
        "s0": [float(v) for v in s0],
        "s1": [float(v) for v in s1],
    }
    return Fitted(model_id, model, doc, cal, cal_scores, sorted(train_events), held_out)


@dataclass
class MethodTally:
    method: str
    label: str
    alpha: float | None
    target: str
    per_event: dict[str, dict[str, int]] = field(default_factory=dict)


def decisions(
    fitted: Fitted, msgs: list[Message], x: np.ndarray, alphas: Sequence[float]
) -> dict[tuple[str, float | None], np.ndarray]:
    """Gate decisions (True = read by people) for every method on these messages."""
    _, s0, s1 = fitted.scores(x)
    out: dict[tuple[str, float | None], np.ndarray] = {
        ("keyword", None): baselines.keyword_gate([m.text for m in msgs]),
        ("threshold_0_5", None): baselines.threshold_gate(s0),
    }
    for alpha in alphas:
        tau0, tau1 = calibrate.thresholds(fitted.calibration, alpha)
        out[("siaga", alpha)] = calibrate.gate(s0, s1, tau0, tau1) >= 1
    return out


LABELS = {
    "keyword": "Keyword filter (B1)",
    "threshold_0_5": "Classifier, threshold 0.5 (B3)",
    "siaga": "Siaga, calibrated (B4)",
}


def tally(
    tallies: dict[tuple[str, float | None, str], MethodTally],
    event: str,
    msgs: list[Message],
    decided: dict[tuple[str, float | None], np.ndarray],
) -> None:
    is_p0 = np.array([m.is_p0 for m in msgs])
    is_req = np.array([m.is_request for m in msgs])
    for (method, alpha), passed in decided.items():
        for target, positive in (("p0", is_p0), ("requests", is_req)):
            key = (method, alpha, target)
            t = tallies.setdefault(key, MethodTally(method, LABELS[method], alpha, target))
            t.per_event[event] = metrics.gate_counts(passed, positive)


def result_rows(tallies: dict[tuple[str, float | None, str], MethodTally]) -> list[dict[str, Any]]:
    rows = []
    order = {"keyword": 0, "threshold_0_5": 1, "siaga": 2}
    for t in sorted(
        tallies.values(), key=lambda t: (t.target != "p0", order.get(t.method, 9), t.alpha if t.alpha else 0)
    ):
        total: dict[str, int] = {}
        per_event = []
        for event, counts in t.per_event.items():
            total = metrics.add(total, counts)
            r = metrics.rates(counts)
            per_event.append(
                {
                    "event": event,
                    "n_messages": counts["n_messages"],
                    "n_positive": counts["n_positive"],
                    "n_missed": counts["n_missed"],
                    "fnr": r["fnr"],
                    "fnr_ci_low": r["fnr_ci_low"],
                    "fnr_ci_high": r["fnr_ci_high"],
                    "read_share": r["read_share"],
                }
            )
        r = metrics.rates(total)
        violations = None
        if t.alpha is not None:
            violations = sum(1 for e in per_event if e["fnr"] is not None and e["fnr"] > t.alpha)
        rows.append(
            {
                "method": t.method,
                "label": t.label,
                "alpha": t.alpha,
                "target": t.target,
                "fnr": r["fnr"],
                "fnr_ci_low": r["fnr_ci_low"],
                "fnr_ci_high": r["fnr_ci_high"],
                "read_share": r["read_share"],
                "n_events": len(per_event),
                "n_messages": total["n_messages"],
                "n_positive": total["n_positive"],
                "n_missed": total["n_missed"],
                "violations": violations,
                "per_event": per_event,
            }
        )
    return rows


def precision_rows(tallies: dict[tuple[str, float | None, str], MethodTally]) -> list[dict[str, Any]]:
    out = []
    for t in tallies.values():
        total: dict[str, int] = {}
        for counts in t.per_event.values():
            total = metrics.add(total, counts)
        r = metrics.rates(total)
        out.append(
            {
                "method": t.method,
                "alpha": t.alpha,
                "target": t.target,
                "n_read": total["n_read"],
                "n_read_positive": total["n_read_positive"],
                "precision": r["precision"],
            }
        )
    return out


def confusion(y_true: Sequence[str], probs: np.ndarray) -> dict[str, Any]:
    pred = probs.argmax(axis=1)
    true = np.array([CLASSES.index(c) for c in y_true])
    k = len(CLASSES)
    cm = np.zeros((k, k), dtype=int)
    for a, b in zip(true, pred, strict=True):
        cm[a, b] += 1
    f1s = []
    for i in range(k):
        tp = cm[i, i]
        fp = cm[:, i].sum() - tp
        fn = cm[i, :].sum() - tp
        denom = 2 * tp + fp + fn
        f1s.append(float(2 * tp / denom) if denom else 0.0)
    return {
        "classes": list(CLASSES),
        "matrix": cm.tolist(),
        "matrix_note": "rows = dataset label, columns = most probable class",
        "per_class_f1": dict(zip(CLASSES, f1s, strict=True)),
        "macro_f1": float(np.mean(f1s)),
        "accuracy": float(np.trace(cm) / cm.sum()),
    }


def fold_certifiability(fitted: Fitted) -> list[dict[str, Any]]:
    return [
        {k: e[k] for k in ("score", "alpha", "n", "k", "tau", "ucb", "certifiable", "read_share")}
        for e in fitted.calibration["entries"]
    ]
