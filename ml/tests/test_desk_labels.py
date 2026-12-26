"""How many labels a desk of its own needs, on a small made-up corpus."""

from __future__ import annotations

import numpy as np
import pytest

from siaga_ml import desk, desk_labels, evaluate, tables
from siaga_ml.humaid import Message

HURT, OTHER = "injured_or_dead_people", "other_relevant_information"
SIZES = {"fire": 400, "flood": 320, "storm": 250}


@pytest.fixture(scope="module")
def corpus() -> evaluate.Corpus:
    """Every third message is urgent, and its embedding says so. The tweet id carries the time."""
    rng = np.random.default_rng(0)
    messages, embeddings = {}, {}
    for event, size in SIZES.items():
        labels = [HURT if i % 3 == 2 else OTHER for i in range(size)]
        rows = [Message(str(i << 22), f"{event} {i}", label, "train", event) for i, label in enumerate(labels)]
        x = rng.normal(scale=0.1, size=(size, 4))
        x[:, 0] += [2 * (label == HURT) for label in labels]
        # The files of the dataset are in no order of time.
        shuffled = rng.permutation(size)
        messages[event], embeddings[event] = [rows[i] for i in shuffled], x[shuffled].astype(np.float32)
    return evaluate.Corpus(messages, embeddings, "toy", "toy")


@pytest.fixture(scope="module")
def rows(corpus: evaluate.Corpus) -> list[dict]:
    fitted = desk.fit(desk.halves(corpus.messages["fire"]), corpus.embeddings["fire"])
    published = (fitted.model, fitted.calibration)
    return desk_labels.measure(corpus, sorted(SIZES), lambda _: published, counts=(240,), splits=2, left=60)


def test_a_desk_labels_the_first_messages_or_those_of_other_disasters(rows: list[dict]) -> None:
    first, others = rows
    assert (first["labelled"], first["labels"], first["n_events"], first["n_trials"]) == ("first_messages", 240, 2, 4)
    assert {(e["event"], e["n_sorted"], len(e["own"])) for e in first["events"]} == {("fire", 160, 2), ("flood", 80, 2)}
    # Fewer than 60 messages would be left of the storm, but it can be the new disaster itself.
    assert (others["labelled"], others["n_events"]) == ("other_disasters", 3)
    assert {e["n_sorted"] for e in others["events"]} == set(SIZES.values())


def test_the_model_of_few_labels_puts_the_urgent_messages_first(rows: list[dict]) -> None:
    reads = rows[0]["read_for_90"]
    assert reads["own"] == pytest.approx(0.3, abs=0.02)  # 90% of the third that is urgent
    assert reads["published"] == pytest.approx(0.3, abs=0.02)
    assert reads["arrival"] == pytest.approx(0.9, abs=0.02)


def test_a_line_counts_only_where_the_labels_certify_it(rows: list[dict]) -> None:
    # 80 of the 240 are urgent and 40 of those set the line: enough at 10%, not at 5%.
    lines = rows[0]["own_lines"]
    assert lines["0.1"]["n_certified"] == 4
    assert lines["0.1"]["read_share"] == pytest.approx(1 / 3, abs=0.05)
    assert lines["0.05"] == {"n_certified": 0, "read_share": None, "missed": None, "n_over": 0}
    assert rows[0]["published_lines"]["0.1"]["n_certified"] == 2  # one model for each disaster, not one for each split


def test_the_tables_say_where_the_line_did_not_hold() -> None:
    line = {"n_certified": 55, "read_share": 0.53, "missed": 0.058, "n_over": 9}
    first = {
        "labelled": "first_messages",
        "labels": 1000,
        "n_events": 15,
        "n_trials": 75,
        "read_for_90": {"own": 0.46, "published": 0.33, "arrival": 0.88},
        "own_lines": {"0.1": line},
        "published_lines": {"0.1": line | {"n_certified": 15, "n_over": 1}},
    }
    others = first | {
        "labelled": "other_disasters",
        "n_events": 18,
        "n_trials": 90,
        "own_lines": {"0.1": line | {"n_certified": 90}},
        "published_lines": {"0.1": line | {"n_certified": 18, "n_over": 2}},
    }
    doc = {
        "commit": "0123abcdef0123",
        "generated_at": "2026-12-27T00:00:00Z",
        "splits": 5,
        "rows": [first, others],
    }
    text = "\n".join(tables.desk_labels_table(doc))
    assert "| The first 1,000 messages of the disaster itself (15) | 46.0% | 33.0% | 88.0% " in text
    assert "| 1,000 messages of other disasters (18) |" in text
    assert "| 73% | 53.0% | 5.8% | 9 of 55 |" in text
    assert "in 2 of the 18" in text
    assert "not pre-registered" in text
    assert "eval/results/desk_labels.json" in text

    said = tables.desk_labels_text(doc)
    assert "held in 81 of 90 trials" in said
    assert "in 46 of 55" in said
    assert "not pre-registered" in said
