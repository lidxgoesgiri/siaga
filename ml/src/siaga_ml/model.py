"""Multinomial logistic regression over the embeddings, exported as data/models/<model_id>.json.

Scores are computed from the exported weights (scaler, linear layer, softmax in float64), the
same arithmetic the Rust gate performs, so Python and Rust agree on every score.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from .humaid import CLASSES, P0_CLASSES, REQUESTS_CLASS

HYPERPARAMETERS: dict[str, Any] = {
    "scaler": "standard (mean and unit variance, fitted on the training embeddings)",
    "solver": "lbfgs",
    "C": 1.0,
    "penalty": "l2",
    "max_iter": 3000,
    "tol": 1e-6,
    "class_weight": None,
    "seed": 0,
}

P0_IDX = [CLASSES.index(c) for c in P0_CLASSES]
REQ_IDX = CLASSES.index(REQUESTS_CLASS)


@dataclass
class LinearModel:
    coef: np.ndarray  # (10, dim)
    intercept: np.ndarray  # (10,)
    mean: np.ndarray  # (dim,)
    scale: np.ndarray  # (dim,)

    def probs(self, x: np.ndarray) -> np.ndarray:
        z = (np.asarray(x, dtype=np.float64) - self.mean) / self.scale
        logits = z @ self.coef.T + self.intercept
        logits -= logits.max(axis=1, keepdims=True)
        e = np.exp(logits)
        return e / e.sum(axis=1, keepdims=True)

    def scores(self, x: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """(probs, s0, s1)."""
        p = self.probs(x)
        s0 = p[:, P0_IDX].sum(axis=1)
        s1 = p[:, REQ_IDX]
        return p, np.minimum(s0, 1.0), np.minimum(s1, s0)

    @classmethod
    def from_json(cls, doc: dict[str, Any]) -> LinearModel:
        scaler = doc["scaler"]
        dim = doc["embedding"]["dim"]
        return cls(
            coef=np.asarray(doc["coef"], dtype=np.float64),
            intercept=np.asarray(doc["intercept"], dtype=np.float64),
            mean=np.asarray(scaler["mean"], dtype=np.float64) if scaler else np.zeros(dim),
            scale=np.asarray(scaler["scale"], dtype=np.float64) if scaler else np.ones(dim),
        )


def train(x: np.ndarray, labels: list[str]) -> LinearModel:
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    y = np.array([CLASSES.index(lbl) for lbl in labels])
    scaler = StandardScaler().fit(x.astype(np.float64))
    clf = LogisticRegression(
        C=HYPERPARAMETERS["C"],
        solver="lbfgs",
        max_iter=HYPERPARAMETERS["max_iter"],
        tol=HYPERPARAMETERS["tol"],
        random_state=HYPERPARAMETERS["seed"],
    )
    clf.fit(scaler.transform(x.astype(np.float64)), y)
    # A class without examples keeps this intercept, which gives it no probability.
    coef = np.zeros((len(CLASSES), x.shape[1]))
    intercept = np.full(len(CLASSES), -1e9)
    # Of two classes scikit-learn gives the weights of the second one alone; those of the first are 0.
    given = clf.classes_[-len(clf.coef_) :]
    intercept[clf.classes_] = 0
    coef[given] = clf.coef_
    intercept[given] = clf.intercept_
    return LinearModel(coef=coef, intercept=intercept, mean=scaler.mean_.copy(), scale=scaler.scale_.copy())


def model_payload(
    model: LinearModel,
    *,
    model_id: str,
    version: str,
    embedding_model: str,
    runtime: str,
    trained_on: list[str],
    held_out: str | None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "model_id": model_id,
        "version": version,
        "kind": "multinomial_logistic_regression",
        "embedding": {
            "model": embedding_model,
            "runtime": runtime,
            "dim": int(model.coef.shape[1]),
            "normalized": True,
        },
        "classes": list(CLASSES),
        "p0_classes": list(P0_CLASSES),
        "requests_class": REQUESTS_CLASS,
        "coef": [[float(v) for v in row] for row in model.coef],
        "intercept": [float(v) for v in model.intercept],
        "scaler": {"mean": [float(v) for v in model.mean], "scale": [float(v) for v in model.scale]},
        "trained_on": sorted(trained_on),
        "held_out": held_out,
        "hyperparameters": HYPERPARAMETERS | (extra or {}),
    }
