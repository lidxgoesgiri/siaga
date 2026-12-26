"""README tables: generated from the result files, and checked against them."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from siaga_ml import calibrate, cli, paths, tables

REPO = paths.REPO_ROOT


def test_committed_tables_match_the_result_files() -> None:
    """README.md and eval/results/README_TABLES.md equal what the committed results produce."""
    assert tables.check() == []


def test_the_readme_says_how_many_labels_a_desk_needs() -> None:
    text = (REPO / "README.md").read_text(encoding="utf-8")
    need = {alpha: calibrate.min_n_zero_misses(alpha, calibrate.DELTA / 2) for alpha in calibrate.ALPHAS}
    assert (
        f"{need[0.05]} of its own requests for help certify both guarantees at \N{GREEK SMALL LETTER ALPHA} = 5%, "
        f"{need[0.02]} at 2% and {need[0.1]} at 10%" in text
    )
    final = json.loads((paths.CALIBRATION_DIR / "final.json").read_text(encoding="utf-8"))
    at = {e["score"]: e for e in final["entries"] if e["alpha"] == 0.05}
    assert (
        f"{at['s0']['n']:,} urgent messages, {at['s1']['n']} of them requests for help, and leaves "
        f"{at['s0']['k']} and {at['s1']['k']} under the line" in text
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


def test_readme_has_every_block() -> None:
    text = (REPO / "README.md").read_text(encoding="utf-8")
    names = {m.group(2) for m in tables.BLOCK.finditer(text)}
    assert names == {"headline", "eval", "load"}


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
