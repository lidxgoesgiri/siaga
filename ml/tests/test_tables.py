"""README tables: generated from the result files, and checked against them."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

import pytest

from siaga_ml import calibrate, cli, paths, tables

REPO = paths.REPO_ROOT


def test_committed_tables_match_the_result_files() -> None:
    """README.md and eval/results/README_TABLES.md equal what the committed results produce."""
    assert tables.check() == []


def test_the_readme_says_how_many_labels_a_desk_needs() -> None:
    text = (REPO / "README.md").read_text(encoding="utf-8")
    # One half of them trains the model, the other half sets the line.
    need = {alpha: 2 * calibrate.min_n_zero_misses(alpha, calibrate.DELTA / 2) for alpha in calibrate.ALPHAS}
    assert (
        f"{need[0.1]} urgent messages in the file certify a line at \N{GREEK SMALL LETTER ALPHA} = 10%, "
        f"{need[0.05]} at 5% and {need[0.02]} at 2%" in text
    )


def test_the_readme_example_of_reading_time_is_the_measured_one() -> None:
    text = (REPO / "README.md").read_text(encoding="utf-8")
    order = json.loads((paths.RESULTS_DIR / "queue_order.json").read_text(encoding="utf-8"))
    maria = next(r for r in order["per_event"] if r["event"] == "hurricane_maria_2017")
    top, arrival = (maria["n_messages"] * maria[k] * 10 / 3600 for k in ("read_for_90", "arrival_for_90"))
    assert f"{top:.1f} hours instead of {arrival:.1f} for the {maria['n_messages']:,} messages of Hurricane" in text


def test_the_readme_table_puts_a_known_and_a_new_disaster_side_by_side() -> None:
    def row(method: str, target: str, fnr: float, over: int | None) -> dict[str, object]:
        rates = {"fnr": fnr, "fnr_ci_low": 0.0, "fnr_ci_high": 0.5, "read_share": 2 * fnr}
        head = {"method": method, "label": method.title(), "alpha": None if over is None else 0.05, "target": target}
        return head | rates | {"violations": over, "n_events": 18}

    known = {"results": [row("keyword", "p0", 0.1, None), row("siaga", "p0", 0.01, 2)]}
    new = {"results": [row("siaga", "requests", 0.4, 0), row("siaga", "p0", 0.02, 2), row("keyword", "p0", 0.2, None)]}
    lines = tables.summary_table(known, new)
    assert lines[-2:] == [
        "| Keyword | 10.0% [0.0%, 50.0%] | 20.0% [0.0%, 50.0%] | n/a | 40.0% |",
        "| Siaga at \N{GREEK SMALL LETTER ALPHA} = 5% | 1.0% [0.0%, 50.0%] | 2.0% [0.0%, 50.0%] | 2 of 18 | 4.0% |",
    ]


def test_the_check_on_the_agent_is_shown_with_what_gets_past_it() -> None:
    doc = {
        "commit": "0123abcdef0123",
        "generated_at": "2026-12-26T00:00:00Z",
        "drafts": 3,
        "untouched_sent_back": 0,
        "errors": [
            {"error": "number", "planted": 5, "sent_back": 5},
            {"error": "team", "planted": 6, "sent_back": 4},
            {"error": "item", "planted": 7, "sent_back": 0},
        ],
    }
    text = "\n".join(tables.agent_check_table(doc))
    assert "(3 drafts of the recorded run)" in text
    assert "| A wrong number, one more or a zero more | 5 | 5 |" in text
    assert "| An item that no report names | 7 | 0 |" in text
    assert "The 2 wrong teams it let through also handle one of the draft's needs." in text
    assert "eval/results/agent_check.json" in text
    line = tables.agent_check_line(doc)
    assert "planted 18 errors in the 3 drafts" in line
    assert "sent back 9 of them" in line
    assert "(0 of 7)" in line


def a_case(*steps: tuple[str, str]) -> dict[str, Any]:
    """What the README reads of the file that scripts/draft_sample.py writes."""
    return {
        "commit": "0123abcdef0123",
        "generated_at": "2026-12-26T00:00:00Z",
        "draft": {
            "team": "sar",
            "place": "Old Mill",
            "summary": "Fetch 9 people from the roof & bring water.",
            "steps": [{"kind": kind, "text": text} for kind, text in steps],
            "reports": [
                {"message_id": "a", "quote": None},
                {"message_id": "b", "quote": "9 on a roof | Old Mill"},
                {"message_id": "c", "quote": "food &amp; water,\nplease"},
            ],
        },
        "reports": [{"id": "a", "s0": 0.01}, {"id": "b", "s0": 0.162}, {"id": "c", "s0": 0.71}],
    }


def test_the_case_shows_the_words_it_rests_on_and_who_did_what() -> None:
    steps = (("read", "Read 3 reports."), ("sent_back", "Sent back: 12."), ("checked", "Checked."))
    text = tables.case_text(a_case(*steps))
    assert "read 3 reports and cites 2 of them. The classifier had scored 1 of the 2 under 0.5" in text
    # The numbers are those the steps use, so the report without a quote counts too.
    assert "| 2 | 0.16 | 9 on a roof \\| Old Mill |\n| 3 | 0.71 | food &amp; water, please |" in text
    assert "| Writer | Read 3 reports. |\n| Check | Sent back: 12. |\n| Check | Checked. |\n| Person |" in text
    assert "> **Search and rescue to Old Mill.** Fetch 9 people from the roof &amp; bring water." in text
    assert "`data/agent/draft-sample.json`, commit `0123abcdef01`" in text


def test_the_case_says_when_no_second_agent_read_it() -> None:
    note = "before there was a second agent"
    assert note in tables.case_text(a_case(("checked", "Checked.")))
    reviewed = tables.case_text(a_case(("checked", "Checked."), ("agreed", "Agrees: one job.")))
    assert note not in reviewed
    assert "| Reviewer | Agrees: one job. |" in reviewed


def test_the_log_has_every_case_of_the_run_with_the_time_of_each_step() -> None:
    def update(at_ms: int, **draft: Any) -> dict[str, Any]:
        base = {"team": None, "author": None, "summary": None, "reports": [], "steps": []}
        return {"at_ms": at_ms, "event": "draft.updated", "data": base | draft}

    def step(second: str, kind: str, text: str) -> dict[str, str]:
        return {"at": f"2026-12-26T13:45:{second}Z", "kind": kind, "text": text}

    read, returned = step("40.500", "read", "Read 2 reports."), step("41.250931307", "sent_back", "Sent back: 12.")
    lines = [
        {"commit": "0123abcdef0123", "generated_at": "2026-12-26T13:45:38.500Z", "event": "kerala_floods_2018"},
        update(2000, id="a", status="working", place="Old Mill", steps=[read]),
        {"at_ms": 2500, "event": "message.decided", "data": {"id": "m"}},
        update(3000, id="b", status="nothing", place="New Mill", steps=[step("41.500", "rules", "No urgent report.")]),
        update(
            4000,
            id="a",
            status="ready",
            place="Old Mill",
            team="sar",
            author="agent",
            summary="Fetch 9 people.",
            reports=[{"message_id": "m", "quote": None}, {"message_id": "n", "quote": "9 on a roof"}],
            steps=[read, returned],
        ),
    ]
    text = tables.agent_log(lines)
    assert "2 cases: 1 drafted by the model, 0 by rules, 1 with nothing to assign. The check sent 1 draft back." in text
    assert "1 draft waits for a person: no team is sent before somebody approves." in text
    # A case counts once, as it ended.
    assert text.count("## ") == 2
    assert "## 1. Old Mill" in text and "## 2. New Mill" in text
    # A no-break space keeps the time on one line in the narrow column.
    assert "| 2.0\u00a0s | Writer | Read 2 reports. |\n| 2.8\u00a0s | Check | Sent back: 12. |" in text
    assert "- Report 2: \u201c9 on a roof\u201d" in text
    assert "> **Search and rescue to Old Mill.** Fetch 9 people." in text
    assert "| 3.0\u00a0s | Rules | No urgent report. |" in text
    assert "commit `0123abcdef01`, before there was a second agent." in text
    assert "The second agent read" not in text
    draft = lines[-1]["data"]
    objected, agreed = step("42.500", "objected", "Objects: two jobs."), step("43.500", "agreed", "Agrees: one.")
    draft["steps"] += [objected, agreed]
    lines.append(update(6000, **draft | {"id": "c", "steps": [read, objected, objected]}))
    text = tables.agent_log(lines)
    assert "The second agent read 2 and agreed with 1; the others carry its objection. 2 drafts wait" in text
    assert "before there was a second agent" not in text


def test_readme_has_every_block() -> None:
    text = (REPO / "README.md").read_text(encoding="utf-8")
    names = {m.group(2) for m in tables.BLOCK.finditer(text)}
    assert names == {"headline", "case", "desk", "eval", "load"}


@pytest.fixture
def sandbox(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    results = tmp_path / "eval" / "results"
    load = tmp_path / "loadtest" / "results"
    shutil.copytree(paths.RESULTS_DIR, results)
    shutil.copytree(REPO / "loadtest" / "results", load)
    monkeypatch.setattr(tables.paths, "RESULTS_DIR", results)
    monkeypatch.setattr(tables, "LOADTEST_DIR", load)
    readme = tmp_path / "README.md"
    readme.write_text(
        "# Title\n\n<!-- tables:begin headline -->\nold\n<!-- tables:end headline -->\n\n"
        "text kept\n\n<!-- tables:begin load -->\n<!-- tables:end load -->\n",
        encoding="utf-8",
    )
    return tmp_path


def test_write_fills_blocks_and_keeps_the_rest(sandbox: Path) -> None:
    readme = sandbox / "README.md"
    out = sandbox / "eval" / "results" / "README_TABLES.md"
    tables.write(out, readme)
    text = readme.read_text(encoding="utf-8")
    assert "\nold\n" not in text and "text kept" in text and text.startswith("# Title\n")
    assert "16 of 18 events" in text  # from loeo.json, siaga at alpha 5%
    assert "| `spike_10x` | 500/s for 60 s |" in text
    assert "not on the hosted instance" in text
    assert tables.check(out, readme) == []


def test_check_fails_when_a_result_changes(sandbox: Path) -> None:
    readme = sandbox / "README.md"
    out = sandbox / "eval" / "results" / "README_TABLES.md"
    tables.write(out, readme)
    steady = tables.LOADTEST_DIR / "steady.json"
    doc = json.loads(steady.read_text(encoding="utf-8"))
    doc["p95_ms"] = 99.0
    steady.write_text(json.dumps(doc), encoding="utf-8")
    problems = tables.check(out, readme)
    assert len(problems) == 1 and "README.md" in problems[0]


def test_check_fails_on_hand_edits(sandbox: Path) -> None:
    readme = sandbox / "README.md"
    out = sandbox / "eval" / "results" / "README_TABLES.md"
    tables.write(out, readme)
    out.write_text(out.read_text(encoding="utf-8").replace("1.8%", "1.7%"), encoding="utf-8")
    readme.write_text(readme.read_text(encoding="utf-8").replace("16 of 18", "17 of 18"), encoding="utf-8")
    assert len(tables.check(out, readme)) == 2


def test_unknown_block_is_reported(sandbox: Path) -> None:
    readme = sandbox / "README.md"
    readme.write_text("<!-- tables:begin nope -->\n<!-- tables:end nope -->\n", encoding="utf-8")
    assert any("nope" in p for p in tables.check(sandbox / "eval" / "results" / "README_TABLES.md", readme))


def test_not_run_lines_name_their_method_in_table_order() -> None:
    status = {
        "baselines": {
            "keyword": {"id": "B1", "status": "run"},
            "llm_only": {"id": "B2", "status": "not_run", "reason": "No key."},
            "siaga_llm": {"id": "B4 with LLM promotion", "status": "not_run", "reason": "Needs the LLM."},
        }
    }
    lines = tables.loeo_table(tables.load("loeo.json"), None, status)
    rows = [line.split(" | ")[0].lstrip("| ") for line in lines if line.endswith("| not run | | | |")]
    notes = [line.split(": not run.")[0] for line in lines if ": not run. " in line]
    assert rows == notes == ["B2 (llm_only)", "B4 with LLM promotion (siaga_llm)"]


@pytest.mark.parametrize(("currency", "shown"), [("USD", "$0.0520"), ("credits", "0.0520 credits")])
def test_llm_costs_are_shown_in_the_providers_currency(currency: str, shown: str) -> None:
    rates = {"fnr": 0.1, "fnr_ci_low": 0.05, "fnr_ci_high": 0.2, "read_share": 0.3}
    head = {"commit": "0123abc", "generated_at": "2026-12-22T00:00:00Z", "model": "m", "currency": currency}
    per = {"llm_messages": 250.0, "prompt_tokens": 1000, "completion_tokens": 200, "cost": 0.052}
    both = {"gate": rates, "gate_and_llm": rates}
    share = {"gate": 0.3, "gate_and_llm": 0.31}
    b2 = head | {"summary": {"p0": rates, "requests": rates, "usage": {"per_1000_messages": per}}}
    row = {"alpha": 0.05, "p0": both, "requests": both, "read_share": share, "usage_per_1000_messages": per}
    lines = tables.llm_sample_table(b2, head | {"results": [row]})
    costs = [line.split(" | ")[-1].removesuffix(" |") for line in lines if line.startswith(("| LLM only", "| Siaga"))]
    assert costs == [shown, "0", shown]


def test_cli_check_exit_code(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tables, "check", lambda: ["differs"])
    assert cli.main(["tables", "--check"]) == 1
    monkeypatch.setattr(tables, "check", lambda: [])
    assert cli.main(["tables", "--check"]) == 0
