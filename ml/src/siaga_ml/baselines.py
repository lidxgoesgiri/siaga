"""Baselines on the same messages: B1 keyword filter and B3 fixed threshold 0.5.

B2 (LLM only) lives in :mod:`siaga_ml.llm_baseline`. The keyword list is locked in
eval/PREREGISTRATION.md; changing it after the first evaluation run breaks the pre-registration.
"""

from __future__ import annotations

import re
from collections.abc import Sequence

import numpy as np

KEYWORDS = frozenset(
    """
    help rescue rescued trapped stranded stuck need needs needed urgent urgently emergency sos 911
    injured injury injuries hurt wounded dead death deaths died dies killed casualties toll bodies
    missing found survivor survivors food water shelter medicine medical supplies
    """.split()
)

_TOKEN = re.compile(r"[a-z0-9]+")


def keyword_match(text: str, keywords: frozenset[str] = KEYWORDS) -> bool:
    """True when any keyword is a whole token of the lower-cased text (tokens are runs of a-z, 0-9)."""
    return any(tok in keywords for tok in _TOKEN.findall(text.lower()))


def keyword_gate(texts: Sequence[str]) -> np.ndarray:
    return np.array([keyword_match(t) for t in texts], dtype=bool)


def threshold_gate(s0: np.ndarray, threshold: float = 0.5) -> np.ndarray:
    """B3: a message is read when the classifier puts at least 0.5 on the P0 classes together."""
    return np.asarray(s0) >= threshold
