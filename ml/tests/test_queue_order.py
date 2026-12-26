"""The order of the queue, the "Urgent" label and the words of distress on a held-out event."""

from __future__ import annotations

import numpy as np
import pytest

from siaga_ml import queue_order, tables


def row() -> dict:
    """Five messages: three pass the line, one is in the queue by a word alone, one is not read."""
    return queue_order.event_row(
        "flood",
        s0=np.array([0.20, 0.90, 0.05, 0.60, 0.01]),
        s1=np.array([0.10, 0.00, 0.05, 0.60, 0.01]),
        g=np.array([2.0, 9.0, 0.5, 6.0, 0.1]),
        urgent=np.array([False, True, True, True, False]),
        request=np.array([False, False, True, True, False]),
        ms=np.array([1, 5, 3, 4, 2]),
        distress=np.array([False, True, True, False, False]),
        first=(1, 2),
    )


def test_the_first_cards_depend_on_the_order() -> None:
    assert row()["first"] == {
        "requests_first": {"1": 1.0, "2": 1.0},  # 0.60 is likely a request, so it stands before 0.90
        "most_likely_urgent_first": {"1": 1.0, "2": 1.0},
        "oldest_first": {"1": 0.0, "2": 0.5},  # the card of time 1 is not urgent, that of time 3 is
    }
    assert row()["first_requests"] == {
        "requests_first": {"1": 1.0, "2": 0.5},
        "most_likely_urgent_first": {"1": 0.0, "2": 0.5},
        "oldest_first": {"1": 0.0, "2": 0.5},
    }


def test_reading_from_the_top_stops_when_the_share_is_reached() -> None:
    assert row()["read_for_90"] == pytest.approx(4 / 5)  # the last urgent card is the fourth
    order, urgent = np.array([0, 1, 2]), np.array([True, True, False, True])
    assert queue_order.read_share(order, urgent, 0.6) == pytest.approx(2 / 4)
    assert queue_order.read_share(order, urgent, 0.9) is None  # one urgent message is not in the queue


def test_in_order_of_arrival_every_message_is_read() -> None:
    # Arrival: 0, 4, 2, 3, 1. The last urgent message is the fifth, and one that nobody queued counts too.
    assert row()["arrival_for_90"] == pytest.approx(5 / 5)


def test_the_label_and_the_words_are_counted_apart_from_the_gate() -> None:
    r = row()
    assert (r["n_messages"], r["n_urgent"], r["n_queue"], r["n_missed"]) == (5, 3, 4, 1)
    assert r["label"] == {"n": 2, "n_urgent": 2}
    assert r["words"] == {"n_added": 1, "n_added_urgent": 1}  # the other word is on a message that passed


def test_the_summary_pools_counts_and_keeps_the_worst_event() -> None:
    worse = row() | {
        "event": "fire",
        "first": {"requests_first": {"2": 0.5}, "oldest_first": {"2": 0.0}},
        "first_requests": {"requests_first": {"2": 0.0}, "oldest_first": {"2": 0.0}},
        "read_for_90": None,
        "arrival_for_90": 0.6,
    }
    s = queue_order.summary([worse, row()])
    assert s["first"]["requests_first"]["2"] == {"mean": 0.75, "lowest": 0.5, "lowest_event": "fire"}
    assert s["first_requests"]["requests_first"]["2"] == {"mean": 0.25, "lowest": 0.0, "lowest_event": "fire"}
    assert s["label"] == {"precision": 1.0, "recall": pytest.approx(4 / 6), "share": pytest.approx(4 / 10)}
    assert s["words"] == {"n_added": 2, "n_added_urgent": 2, "n_missed_before": 2, "n_missed_after": 0}
    assert s["queue_share"] == pytest.approx(8 / 10)
    assert s["read_for_90"] == {"median": pytest.approx(0.8), "highest": pytest.approx(0.8), "n_events": 1}
    # Of the same events, so the two medians can stand side by side.
    assert s["arrival_for_90"] == {"median": pytest.approx(1.0), "lowest": pytest.approx(1.0), "n_events": 1}


def test_the_words_are_the_servers() -> None:
    words = queue_order.distress_words()
    assert words.search("Building collapsed on 5th street, people screaming under the rubble")
    assert words.search("Family of 5 ON THEIR ROOFTOP in Aluva")
    assert not words.search("Donate to the relief fund today #KeralaSOS")


def test_the_table_names_every_order_and_both_shares() -> None:
    doc = {
        "commit": "0123abcdef0123",
        "generated_at": "2026-12-26T00:00:00Z",
        "alpha": 0.05,
        "events": ["flood", "fire"],
        "summary": queue_order.summary([event_with_100(), event_with_100()]),
        "per_event": [event_with_100(), event_with_100() | {"event": "fire", "read_for_90": None}],
    }
    text = "\n".join(tables.queue_order_table(doc))
    assert "| Requests for help first, as in the console | 40.0% | 70.0% (lowest event 70.0%) | 30.0% | 60.0%" in text
    assert "| Most likely urgent first | 2.0% | 100.0% (lowest event 100.0%) | 3.0% | 90.0%" in text
    assert "| Oldest first | 5.0% | 50.0% (lowest event 50.0%) | 6.0% | 40.0% (lowest event 40.0%) |" in text
    assert (
        "The lowest event in the console's order is `flood` among the first 20 cards (3 urgent messages in all) "
        "and `flood` among the first 100 (3)." in text
    )
    assert "eval/results/queue_order.json" in text
    assert "The queue of `fire` holds fewer than 90% of its urgent messages" in text
    assert "In order of arrival it takes 100.0% in the median event" in text
    line = tables.first_cards_line(doc)
    assert "40.0% of the first 20 cards are requests for help and 70.0% are urgent, against 5.0% and 50.0%" in line
    assert "80.0% of all messages, against 100.0% in order of arrival" in line
    assert line.endswith("(median event; the queue of `fire` holds fewer than 90% of them).")


def event_with_100() -> dict:
    return row() | {
        "first": {
            "requests_first": {"20": 0.7, "100": 0.6},
            "most_likely_urgent_first": {"20": 1.0, "100": 0.9},
            "oldest_first": {"20": 0.5, "100": 0.4},
        },
        "first_requests": {
            "requests_first": {"20": 0.4, "100": 0.3},
            "most_likely_urgent_first": {"20": 0.02, "100": 0.03},
            "oldest_first": {"20": 0.05, "100": 0.06},
        },
    }
