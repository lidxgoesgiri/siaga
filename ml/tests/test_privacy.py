from __future__ import annotations

import json
from pathlib import Path

import pytest

from siaga_ml.privacy import MASK, mask_phones


def load_cases(repo_root: Path) -> list[dict[str, str]]:
    doc = json.loads((repo_root / "contracts/fixtures/data/phone-mask-cases.json").read_text(encoding="utf-8"))
    assert doc["mask"] == MASK
    return doc["cases"]


def test_every_shared_case(repo_root: Path) -> None:
    cases = load_cases(repo_root)
    assert cases, "no cases"
    for case in cases:
        assert mask_phones(case["input"]) == case["expected"], case["why"]


def test_masking_is_idempotent(repo_root: Path) -> None:
    for case in load_cases(repo_root):
        assert mask_phones(case["expected"]) == case["expected"], case["why"]


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("call 0812 3456 7890 now", "call [phone] now"),
        ("id12345678901", "id12345678901"),
        ("", ""),
    ],
)
def test_examples(text: str, expected: str) -> None:
    assert mask_phones(text) == expected
