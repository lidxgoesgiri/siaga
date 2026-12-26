"""Tests for scripts/draft_sample.py, and that the landing page's draft is the one in the recording."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("draft_sample", ROOT / "scripts/draft_sample.py")
assert spec and spec.loader
draft_sample = importlib.util.module_from_spec(spec)
spec.loader.exec_module(draft_sample)

HEADER = {
    "kind": "recording",
    "commit": "a" * 40,
    "generated_at": "2026-12-26T02:00:00Z",
    "fixture": False,
    "event": "kerala_floods_2018",
    "speed": 300.0,
    "alpha": 0.05,
}


CORPUS = json.loads((ROOT / "data/replay/kerala_floods_2018.json").read_text(encoding="utf-8"))["messages"]
OTHER, URGENT = (next(m["t"] for m in CORPUS if m["is_p0"] is urgent) for urgent in (False, True))


def message(id: str, t: float, s0: float) -> dict:
    return {"event": "message.decided", "data": {"id": id, "text": f"text of {id}", "t": t, "s0": s0, "g": 2.0}}


def draft(id: str, place: str, status: str, author: str | None, *kinds: str, cites: str = "") -> dict:
    reports = [{"message_id": m, "found": "incident", "quote": "text of" if m in cites else None} for m in ("m1", "m2")]
    steps = [{"at": "2026-12-26T02:00:01Z", "kind": kind, "text": kind} for kind in kinds]
    return {
        "event": "draft.updated",
        "data": {"id": id, "place": place, "status": status, "author": author, "reports": reports, "steps": steps},
    }


RECORDING = [
    HEADER,
    message("m1", OTHER, s0=0.5),
    message("m2", URGENT, s0=0.49),
    draft("d1", "Kochi", "working", None, "read"),
    draft("d1", "Kochi", "ready", "agent", "read", "draft", "sent_back", "draft", "checked", cites="m1 m2"),
    draft("d2", "Aluva", "ready", "rules", "read", "rules", cites="m2"),
    draft("d1", "Kochi", "approved", "agent", "sent_back", "draft", "checked", "approved", cites="m1 m2"),
    draft("d3", "Thrissur", "nothing", "agent", "read", "nothing"),
    draft("d4", "Munnar", "working", None, "read"),
    draft("d5", "Idukki", "ready", "agent", "read", "draft", "checked", cites="m2"),
]


def test_takes_the_last_state_of_a_draft_with_the_reports_it_read() -> None:
    sample = draft_sample.sample(RECORDING, "Kochi")
    assert sample["draft"]["status"] == "approved"
    assert [r["text"] for r in sample["reports"]] == ["text of m1", "text of m2"]
    assert [r["t"] for r in sample["reports"]] == [OTHER, URGENT]
    assert (sample["event"], sample["event_name"], sample["alpha"]) == ("kerala_floods_2018", "Kerala Floods", 0.05)
    assert (sample["commit"], sample["generated_at"], sample["fixture"]) == ("a" * 40, HEADER["generated_at"], False)


def test_counts_every_draft_of_the_run() -> None:
    assert draft_sample.sample(RECORDING, "Kochi")["run"] == {
        "messages": 2,
        "finished": 4,
        "by_model": 2,
        "by_rules": 1,
        "nothing": 1,
        "sent_back": 1,
        # By the model only, and each post once: two posts, one of them labelled urgent in the dataset.
        "cited": 2,
        "cited_urgent": 1,
        # The classifier had called only the other one urgent.
        "cited_low": 1,
        "cited_low_urgent": 1,
    }


def test_takes_the_steps_of_another_draft_that_was_sent_back_and_then_passed() -> None:
    steps = draft_sample.sample(RECORDING, "Idukki")["returned"]
    assert [s["kind"] for s in steps] == ["sent_back", "draft", "checked", "approved"]
    # The draft on show has its own steps.
    assert draft_sample.sample(RECORDING, "Kochi")["returned"] is None
    # Rules take over from a model whose drafts never pass: that one was not corrected.
    failed = draft("d1", "Kochi", "ready", "rules", "read", "draft", "sent_back", "rules", cites="m1")
    assert draft_sample.sample([*RECORDING, failed], "Idukki")["returned"] is None


def test_refuses_a_place_without_a_draft_of_the_model() -> None:
    for place in ("Aluva", "Thrissur", "Munnar", "Paris"):
        with pytest.raises(SystemExit):
            draft_sample.sample(RECORDING, place)


def test_the_landing_page_shows_a_draft_of_the_committed_recording() -> None:
    committed = json.loads((ROOT / draft_sample.OUT).read_text(encoding="utf-8"))
    lines = draft_sample.read(ROOT / draft_sample.RECORDING)
    assert committed == draft_sample.sample(lines, committed["draft"]["place"])


def test_the_rules_drafted_only_what_the_model_did_not_answer() -> None:
    # The landing page gives this reason next to their number.
    events = draft_sample.read(ROOT / draft_sample.RECORDING)[1:]
    drafts = {e["data"]["id"]: e["data"] for e in events if e["event"] == "draft.updated"}
    reasons = [s["text"] for d in drafts.values() for s in d["steps"] if s["kind"] == "rules"]
    assert reasons and all("calls are used up" in reason or "no usable answer" in reason for reason in reasons)


def test_the_readme_names_the_number_that_the_check_sent_back() -> None:
    steps = json.loads((ROOT / draft_sample.OUT).read_text(encoding="utf-8"))["returned"]
    assert "The number 4042 is in no cited report." in next(s["text"] for s in steps if s["kind"] == "sent_back")
    assert "4,042" in (ROOT / "README.md").read_text(encoding="utf-8")


def test_the_readme_says_what_the_agent_added_with_the_counts_of_the_sample() -> None:
    run = json.loads((ROOT / draft_sample.OUT).read_text(encoding="utf-8"))["run"]
    assert (
        f"its {run['by_model']} drafts cite {run['cited']} posts. The classifier had scored {run['cited_low']} of them"
        f" under 0.5, so the queue did not mark them urgent, and {run['cited_low_urgent']} of those {run['cited_low']}"
        " are urgent by the dataset's labels."
    ) in (ROOT / "README.md").read_text(encoding="utf-8")


def test_the_readme_says_how_many_requests_name_no_town() -> None:
    events = draft_sample.read(ROOT / draft_sample.RECORDING)[1:]
    placed = {i for e in events if e["event"] == "incident.upserted" for i in e["data"]["message_ids"]}
    asks = {e["data"]["id"] for e in events if e["event"] == "message.decided" and e["data"]["s1"] >= 0.5}
    assert f"{len(asks - placed)} of the {len(asks)} likely urgent requests for help name no town" in (
        ROOT / "README.md"
    ).read_text(encoding="utf-8")
