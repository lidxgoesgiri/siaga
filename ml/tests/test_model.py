from __future__ import annotations

import numpy as np

from siaga_ml.humaid import CLASSES
from siaga_ml.model import LinearModel, model_payload, train


def toy(n_per_class: int = 30, dim: int = 16, seed: int = 0) -> tuple[np.ndarray, list[str]]:
    rng = np.random.default_rng(seed)
    centers = rng.normal(size=(len(CLASSES), dim))
    x = np.concatenate([c + 0.5 * rng.normal(size=(n_per_class, dim)) for c in centers]).astype(np.float32)
    x /= np.linalg.norm(x, axis=1, keepdims=True)
    labels = [c for c in CLASSES for _ in range(n_per_class)]
    return x, labels


def test_exported_weights_reproduce_sklearn(validator) -> None:
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    x, labels = toy()
    model = train(x, labels)
    y = np.array([CLASSES.index(c) for c in labels])
    sc = StandardScaler().fit(x.astype(np.float64))
    ref = LogisticRegression(C=1.0, max_iter=3000, tol=1e-6, random_state=0).fit(sc.transform(x.astype(np.float64)), y)
    want = ref.predict_proba(sc.transform(x.astype(np.float64)))
    doc = model_payload(
        model, model_id="final", version="v1", embedding_model="m", runtime="r", trained_on=["a_2017"], held_out=None
    )
    again = LinearModel.from_json(doc)
    probs, s0, s1 = again.scores(x)
    assert np.max(np.abs(probs - want)) < 1e-9
    assert np.all(s1 <= s0) and np.allclose(probs.sum(axis=1), 1.0)
    validator("data/models/final.json", doc)


def test_a_class_without_examples_gets_no_probability() -> None:
    x, labels = toy()
    for kinds in (2, 4):
        keep = np.array([CLASSES.index(c) < kinds for c in labels])
        probs, _, _ = train(x[keep], [c for c, k in zip(labels, keep, strict=True) if k]).scores(x[keep])
        assert probs[:, kinds:].max() == 0
        assert np.allclose(probs.sum(axis=1), 1.0)
        assert (probs.argmax(axis=1) == [CLASSES.index(c) for c, k in zip(labels, keep, strict=True) if k]).mean() > 0.9
