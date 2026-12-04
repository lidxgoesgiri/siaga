"""Tests for scripts/ci/check_parity.py, using the golden-scores fixture."""

from __future__ import annotations

import copy
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("check_parity", ROOT / "scripts/ci/check_parity.py")
assert spec and spec.loader
check_parity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check_parity)

GOLDEN = json.loads((ROOT / "contracts/fixtures/data/golden-scores.json").read_text(encoding="utf-8"))


def as_cli_output(golden: dict) -> list[dict]:
    return [{"s0": m["s0"], "s1": m["s1"], "probs": list(m["probs"])} for m in golden["messages"]]


def test_identical_scores_have_no_difference() -> None:
    worst, _ = check_parity.compare(GOLDEN, as_cli_output(GOLDEN))
    assert worst == 0.0


def test_reports_the_largest_difference() -> None:
    scored = as_cli_output(GOLDEN)
    scored[3]["probs"][2] += 2e-5
    scored[5]["s1"] += 1e-6
    worst, where = check_parity.compare(GOLDEN, scored)
    assert worst == pytest.approx(2e-5)
    assert GOLDEN["messages"][3]["id"] in where and "probs[2]" in where
    assert worst > GOLDEN["tolerance"]


def test_missing_lines_fail() -> None:
    golden = copy.deepcopy(GOLDEN)
    with pytest.raises(ValueError):
        check_parity.compare(golden, as_cli_output(golden)[:-1])
