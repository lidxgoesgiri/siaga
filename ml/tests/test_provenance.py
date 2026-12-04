from __future__ import annotations

import json
import re
import subprocess
from datetime import UTC, datetime
from pathlib import Path

import pytest

from siaga_ml.provenance import Provenance, write_json

COMMIT_SHA = re.compile(r"^[0-9a-f]{7,40}(-dirty)?$")
# A throwaway repository: its own identity, no signing.
GIT_OPTIONS = ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"]


def git(repo: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(repo), *GIT_OPTIONS, *args], check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    git(tmp_path, "init", "--quiet")
    (tmp_path / "tracked.txt").write_text("a\n")
    git(tmp_path, "add", "tracked.txt")
    git(tmp_path, "commit", "--quiet", "-m", "first")
    return tmp_path


def test_clean_tree_gives_a_plain_commit(repo: Path) -> None:
    prov = Provenance.capture(repo=repo, now=datetime(2026, 12, 1, 7, 30, 15, 999, tzinfo=UTC))
    assert COMMIT_SHA.match(prov.commit) and not prov.commit.endswith("-dirty")
    assert prov.generated_at == "2026-12-01T07:30:15Z"
    assert prov.production_ready


def test_untracked_files_do_not_count_but_edits_do(repo: Path) -> None:
    (repo / "new.txt").write_text("b\n")
    assert not Provenance.capture(repo=repo).commit.endswith("-dirty")
    (repo / "tracked.txt").write_text("changed\n")
    prov = Provenance.capture(repo=repo)
    assert prov.commit.endswith("-dirty") and COMMIT_SHA.match(prov.commit)
    assert not prov.production_ready


def test_fixtures_are_never_production_ready(repo: Path) -> None:
    assert not Provenance.capture(repo=repo, fixture=True).production_ready


def test_write_json_puts_provenance_first(tmp_path: Path) -> None:
    prov = Provenance(commit="0123abc", generated_at="2026-12-01T00:00:00Z")
    out = tmp_path / "nested" / "result.json"
    write_json(out, {"event": "x", "n": 3}, prov)
    text = out.read_text(encoding="utf-8")
    assert text.endswith("\n")
    assert list(json.loads(text)) == ["commit", "generated_at", "fixture", "event", "n"]


def test_write_json_refuses_provenance_in_the_payload(tmp_path: Path) -> None:
    prov = Provenance(commit="0123abc", generated_at="2026-12-01T00:00:00Z")
    with pytest.raises(ValueError, match="fixture"):
        write_json(tmp_path / "x.json", {"fixture": False}, prov)
