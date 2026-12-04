"""Clopper-Pearson thresholds: for each score and alpha, the largest tau whose one-sided upper
bound on the miss rate, U(k(tau), n) at confidence 1 - delta/2, stays at or below alpha.

k(tau) counts guarded calibration messages scoring below tau. The scan runs from small tau upward
and stops at the first failure (fixed-sequence testing), so it needs no multiplicity correction.
Because U grows with k, the scan ends at the largest k* with U(k*, n) <= alpha, and the largest tau
with k(tau) = k* is the (k* + 1)-th smallest guarded score.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy.stats import beta

ALPHAS = (0.02, 0.05, 0.1)
DELTA = 0.05
HIST_BINS = 50


def cp_upper(k: int, n: int, delta: float) -> float:
    """One-sided upper bound U(k, n) = BetaInv(1 - delta; k + 1, n - k); 1 when k >= n."""
    if n <= 0 or k >= n:
        return 1.0
    return float(beta.ppf(1 - delta, k + 1, n - k))


def cp_lower(k: int, n: int, delta: float) -> float:
    """One-sided lower bound L(k, n) = BetaInv(delta; k, n - k + 1); 0 when k = 0."""
    if n <= 0 or k <= 0:
        return 0.0
    return float(beta.ppf(delta, k, n - k + 1))


def cp_interval(k: int, n: int, level: float = 0.95) -> tuple[float | None, float | None]:
    """Two-sided Clopper-Pearson interval; (None, None) when n = 0."""
    if n == 0:
        return None, None
    tail = (1 - level) / 2
    return cp_lower(k, n, tail), cp_upper(k, n, tail)


def min_n_zero_misses(alpha: float, delta: float) -> int:
    """Fewest guarded messages for which k = 0 certifies alpha."""
    n = 1
    while cp_upper(0, n, delta) > alpha:
        n += 1
    return n


def certify(positive_scores: np.ndarray, all_scores: np.ndarray, alpha: float, delta: float) -> dict[str, Any]:
    """One calibration entry (without the score name): tau, k, ucb, read_share, or a reason."""
    v = np.sort(np.asarray(positive_scores, dtype=np.float64))
    n = len(v)
    k_star = -1
    for k in range(n):
        if cp_upper(k, n, delta) <= alpha:
            k_star = k
        else:
            break
    if k_star < 0:
        need = min_n_zero_misses(alpha, delta)
        reason = (
            f"Not certifiable at {alpha:.0%}: with {n} guarded calibration messages the upper bound is above "
            f"alpha even with no miss; at least {need} are needed (delta/2 = {delta:g})."
        )
        return {"alpha": alpha, "delta": delta, "n": n, "k": None, "tau": None, "ucb": None,
                "certifiable": False, "reason": reason, "read_share": None}  # fmt: skip
    tau = float(v[k_star])
    k = int(np.sum(v < tau))  # ties at tau count as passing, so k <= k_star
    return {
        "alpha": alpha,
        "delta": delta,
        "n": n,
        "k": k,
        "tau": tau,
        "ucb": cp_upper(k, n, delta),
        "certifiable": True,
        "reason": None,
        "read_share": float(np.mean(np.asarray(all_scores) >= tau)),
    }


def histogram(scores: np.ndarray, positive: np.ndarray, bins: int = HIST_BINS) -> dict[str, Any]:
    edges = np.linspace(0.0, 1.0, bins + 1)
    pos, _ = np.histogram(scores[positive], bins=edges)
    neg, _ = np.histogram(scores[~positive], bins=edges)
    return {"bin_edges": [round(float(e), 6) for e in edges], "positive": pos.tolist(), "negative": neg.tolist()}


def calibration_payload(
    *,
    model_id: str,
    version: str,
    calibrated_on: list[str],
    s0: np.ndarray,
    s1: np.ndarray,
    is_p0: np.ndarray,
    is_request: np.ndarray,
    alphas: tuple[float, ...] = ALPHAS,
    delta: float = DELTA,
) -> dict[str, Any]:
    entries = []
    for alpha in alphas:
        for score, values, guarded in (("s0", s0, is_p0), ("s1", s1, is_request)):
            entries.append({"score": score} | certify(values[guarded], values, alpha, delta / 2))
    return {
        "model_id": model_id,
        "version": version,
        "delta": delta,
        "alphas": list(alphas),
        "calibrated_on": sorted(calibrated_on),
        "n_calibration": len(s0),
        "entries": entries,
        "histograms": {"s0": histogram(s0, is_p0), "s1": histogram(s1, is_request)},
    }


def thresholds(calibration: dict[str, Any], alpha: float) -> tuple[float | None, float | None]:
    """(tau0, tau1) at alpha; None for a guarantee that is not certifiable there."""
    taus: dict[str, float | None] = {"s0": None, "s1": None}
    for e in calibration["entries"]:
        if e["alpha"] == alpha:
            taus[e["score"]] = e["tau"] if e["certifiable"] else None
    return taus["s0"], taus["s1"]


def gate(s0: np.ndarray, s1: np.ndarray, tau0: float | None, tau1: float | None) -> np.ndarray:
    """g = max(s0/tau0, s1/tau1) over the certified guarantees; +inf when neither is certified,
    so every message goes to people (the safe fallback)."""
    g = np.zeros(len(s0))
    if tau0 is None and tau1 is None:
        return np.full(len(s0), np.inf)
    if tau0 is not None:
        g = np.maximum(g, s0 / tau0 if tau0 > 0 else np.full(len(s0), np.inf))
    if tau1 is not None:
        g = np.maximum(g, s1 / tau1 if tau1 > 0 else np.full(len(s1), np.inf))
    return g
