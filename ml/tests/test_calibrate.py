from __future__ import annotations

import numpy as np
import pytest

from siaga_ml import calibrate
from siaga_ml.calibrate import certify, cp_interval, cp_lower, cp_upper, gate, min_n_zero_misses


def test_cp_bounds_match_the_spec_numbers() -> None:
    assert cp_upper(0, 149, 0.05) <= 0.02 < cp_upper(0, 148, 0.05)
    assert min_n_zero_misses(0.02, 0.05) == 149
    assert min_n_zero_misses(0.02, 0.025) == 183
    assert cp_upper(5, 5, 0.05) == 1.0
    assert cp_lower(0, 10, 0.05) == 0.0
    low, high = cp_interval(3, 100)
    assert low is not None and high is not None and low < 0.03 < high
    assert cp_interval(0, 0) == (None, None)


def brute_force_tau(pos: np.ndarray, alpha: float, delta: float) -> float | None:
    """Scan every candidate tau upward, stop at the first failure, keep the last success."""
    best = None
    for tau in np.sort(np.unique(np.concatenate([pos, [0.0]]))):
        k = int(np.sum(pos < tau))
        if cp_upper(k, len(pos), delta) <= alpha:
            best = float(tau)
        else:
            break
    return best


@pytest.mark.parametrize("seed", range(6))
def test_certify_equals_fixed_sequence_scan(seed: int) -> None:
    rng = np.random.default_rng(seed)
    pos = rng.beta(2, 1, size=int(rng.integers(150, 900)))
    allv = np.concatenate([pos, rng.beta(1, 4, size=2000)])
    for alpha in calibrate.ALPHAS:
        e = certify(pos, allv, alpha, 0.025)
        want = brute_force_tau(pos, alpha, 0.025)
        if want is None or (want == 0.0 and e["tau"] is None):
            assert not e["certifiable"]
            continue
        assert e["certifiable"] and e["tau"] == want
        assert e["ucb"] <= alpha
        assert e["k"] == int(np.sum(pos < e["tau"]))
        assert e["read_share"] == pytest.approx(np.mean(allv >= e["tau"]))
        # One step further would break the bound.
        assert cp_upper(e["k"] + 1, len(pos), 0.025) > alpha


def test_too_few_positives_is_not_certifiable_with_a_reason() -> None:
    e = certify(np.full(100, 0.9), np.full(500, 0.5), 0.02, 0.025)
    assert not e["certifiable"]
    assert e["tau"] is None and e["k"] is None and e["ucb"] is None and e["read_share"] is None
    assert "183" in e["reason"]


def test_gate_uses_only_certified_thresholds() -> None:
    s0 = np.array([0.5, 0.1, 0.05])
    s1 = np.array([0.0, 0.09, 0.01])
    assert list(gate(s0, s1, 0.2, None) >= 1) == [True, False, False]
    assert list(gate(s0, s1, 0.2, 0.08) >= 1) == [True, True, False]
    assert list(gate(s0, s1, None, None) >= 1) == [True, True, True]


def test_calibration_payload_validates(validator) -> None:
    rng = np.random.default_rng(1)
    n = 3000
    labels = rng.choice(10, size=n)
    is_p0 = labels < 3
    is_req = labels == 0
    s0 = np.where(is_p0, rng.beta(4, 2, n), rng.beta(1, 6, n))
    s1 = np.minimum(s0, np.where(is_req, rng.beta(4, 2, n), rng.beta(1, 8, n)))
    doc = calibrate.calibration_payload(
        model_id="loeo-x", version="v", calibrated_on=["x_2017"], s0=s0, s1=s1, is_p0=is_p0, is_request=is_req
    )
    validator("data/calibration/loeo-x.json", doc)
