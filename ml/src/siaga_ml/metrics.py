"""Miss rates, read shares and their Clopper-Pearson intervals."""

from __future__ import annotations

from typing import Any

import numpy as np

from .calibrate import cp_interval


def gate_counts(passed: np.ndarray, positive: np.ndarray) -> dict[str, int]:
    passed = np.asarray(passed, dtype=bool)
    positive = np.asarray(positive, dtype=bool)
    return {
        "n_messages": len(passed),
        "n_positive": int(positive.sum()),
        "n_missed": int((positive & ~passed).sum()),
        "n_read": int(passed.sum()),
        "n_read_positive": int((positive & passed).sum()),
    }


def rates(counts: dict[str, int]) -> dict[str, Any]:
    n_pos, missed = counts["n_positive"], counts["n_missed"]
    low, high = cp_interval(missed, n_pos)
    return {
        "fnr": missed / n_pos if n_pos else None,
        "fnr_ci_low": low,
        "fnr_ci_high": high,
        "read_share": counts["n_read"] / counts["n_messages"],
        "precision": counts["n_read_positive"] / counts["n_read"] if counts["n_read"] else None,
    }


def add(a: dict[str, int], b: dict[str, int]) -> dict[str, int]:
    return {k: a.get(k, 0) + b[k] for k in b}
