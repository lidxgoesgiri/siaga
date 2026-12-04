"""README tables: generated from the result files, and checked against them."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from siaga_ml import cli, paths, tables

REPO = paths.REPO_ROOT


def test_committed_tables_match_the_result_files() -> None:
    """README.md and eval/results/README_TABLES.md equal what the committed results produce."""
    assert tables.check() == []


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
    assert "old" not in text and "text kept" in text and text.startswith("# Title\n")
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
    text = tables.render()
    rows = [line.split(" | ")[0].lstrip("| ") for line in text.splitlines() if line.endswith("| not run | | | |")]
    notes = [line.split(": not run.")[0] for line in text.splitlines() if ": not run. " in line]
    assert rows == notes == ["B2 (llm_only)", "B4 with LLM promotion (siaga_llm)"]


def test_cli_check_exit_code(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tables, "check", lambda: ["differs"])
    assert cli.main(["tables", "--check"]) == 1
    monkeypatch.setattr(tables, "check", lambda: [])
    assert cli.main(["tables", "--check"]) == 0
