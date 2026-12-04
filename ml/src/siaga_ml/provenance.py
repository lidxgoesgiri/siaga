"""Provenance of committed result files: the commit that produced them, when, and whether they
are fixtures (contracts/schemas/data/provenance.schema.json).

Capture the provenance once, before a script writes anything, and pass the same value to every
file it writes: otherwise the files written first make the tree dirty for the ones after them.
"""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class Provenance:
    commit: str
    generated_at: str
    fixture: bool = False

    @classmethod
    def capture(cls, *, fixture: bool = False, repo: Path | None = None, now: datetime | None = None) -> Provenance:
        """HEAD of the repository at `repo` (default: the working directory), with a -dirty suffix
        when tracked files have uncommitted changes."""
        where = repo or Path.cwd()
        commit = _git(where, "rev-parse", "HEAD")
        if _git(where, "status", "--porcelain", "--untracked-files=no"):
            commit += "-dirty"
        moment = (now or datetime.now(UTC)).astimezone(UTC).replace(microsecond=0)
        return cls(commit=commit, generated_at=moment.isoformat().replace("+00:00", "Z"), fixture=fixture)

    @property
    def production_ready(self) -> bool:
        """True when the production guard accepts the file: not a fixture, not from a dirty tree."""
        return not self.fixture and not self.commit.endswith("-dirty")

    def fields(self) -> dict[str, Any]:
        return {"commit": self.commit, "generated_at": self.generated_at, "fixture": self.fixture}


def write_json(path: Path, payload: dict[str, Any], provenance: Provenance, *, compact: bool = False) -> None:
    """Writes `payload` with the provenance fields first, as UTF-8 JSON with a trailing newline.

    `compact` writes one line without spaces, for large files (replay corpora, calibration scores)."""
    clash = sorted(set(payload) & {"commit", "generated_at", "fixture"})
    if clash:
        raise ValueError(f"payload must not set provenance fields itself: {', '.join(clash)}")
    path.parent.mkdir(parents=True, exist_ok=True)
    document = provenance.fields() | payload
    if compact:
        text = json.dumps(document, ensure_ascii=False, separators=(",", ":"))
    else:
        text = json.dumps(document, indent=2, ensure_ascii=False)
    path.write_text(text + "\n", encoding="utf-8")


def _git(repo: Path, *args: str) -> str:
    result = subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True)
    return result.stdout.strip()
