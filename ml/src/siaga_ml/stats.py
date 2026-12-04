"""data/stats/<event>.json: labeled tweets per hour and the P0 share, from tweet id timestamps."""

from __future__ import annotations

from collections import Counter
from typing import Any

from .events import name
from .humaid import CLASSES, Message, iso_ms

HOUR_MS = 3_600_000


def event_stats(event: str, messages: list[Message]) -> dict[str, Any]:
    stamps = [m.ms for m in messages]
    start, end = min(stamps), max(stamps)
    first_hour = start - start % HOUR_MS
    n_hours = (end - first_hour) // HOUR_MS + 1
    per_hour = [0] * n_hours
    per_hour_p0 = [0] * n_hours
    for m, ms in zip(messages, stamps, strict=True):
        h = (ms - first_hour) // HOUR_MS
        per_hour[h] += 1
        if m.is_p0:
            per_hour_p0[h] += 1
    counts = Counter(m.label for m in messages)
    n_p0 = sum(1 for m in messages if m.is_p0)
    p0_t = sorted((ms - start) / 1000 for m, ms in zip(messages, stamps, strict=True) if m.is_p0)
    return {
        "event": event,
        "event_name": name(event),
        "start_at": iso_ms(start),
        "end_at": iso_ms(end),
        "n_labeled": len(messages),
        "n_p0": n_p0,
        "share_p0": n_p0 / len(messages),
        "per_class": {c: counts.get(c, 0) for c in CLASSES},
        "hour_labels": [iso_ms(first_hour + i * HOUR_MS).replace(".000Z", "Z") for i in range(n_hours)],
        "per_hour": per_hour,
        "per_hour_p0": per_hour_p0,
        "p0_t": p0_t,
    }
