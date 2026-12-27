"""Tests for scripts/verify_audit.py: a log that a server wrote, and what a changed copy of it gives away."""

from __future__ import annotations

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("verify_audit", ROOT / "scripts/verify_audit.py")
assert spec and spec.loader
verify_audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify_audit)

# The log of a small run on a local server, as GET /v1/runs/{run_id}/audit gave it.
SAMPLE = ROOT / "contracts/fixtures/api/run-audit.txt"


def lines() -> list[str]:
    return verify_audit.read(SAMPLE)


def sealed(entry: dict) -> str:
    text = json.dumps(entry)
    return f"{hashlib.sha256(text.encode()).hexdigest()}  {text}"


def entry(line: str) -> dict:
    return json.loads(line[66:])


def rewritten(log: list[str], n: int, **changes: object) -> list[str]:
    """The log with entry `n` changed and every hash from there on made anew."""
    out = log[: n - 1]
    for line in log[n - 1 :]:
        fields = {**entry(line), "prev": out[-1][:64] if out else None}
        out.append(sealed(fields | changes if fields["seq"] == n else fields))
    return out


def test_a_log_as_the_server_wrote_it_is_unbroken() -> None:
    assert len(lines()) > 5
    assert verify_audit.problem(lines()) is None


@pytest.mark.parametrize(
    ("change", "says"),
    [
        (lambda log: [*log[:3], log[3].replace('"actor" : "', '"actor" : "x'), *log[4:]], "entry 4 is not the text"),
        (lambda log: [*log[:3], sealed(entry(log[3]) | {"actor": "x"}), *log[4:]], "entry 5 does not follow"),
        (lambda log: [*log[:3], *log[4:]], "entry 4 does not follow"),
        (lambda log: [log[0], log[2], log[1], *log[3:]], "entry 2 does not follow"),
        (lambda log: log[1:], "entry 1 does not follow"),
        (lambda log: [*log, "not a line of a log"], "is not the text"),
        (lambda log: [], "no entries"),
    ],
)
def test_a_changed_copy_gives_itself_away(change, says: str) -> None:
    assert says in verify_audit.problem(change(lines()))


def test_a_log_made_anew_shows_against_an_earlier_copy(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    log = lines()
    earlier, later = tmp_path / "earlier.txt", tmp_path / "later.txt"
    earlier.write_text("\n".join(log[:4]) + "\n", encoding="utf-8")

    later.write_text("\n".join(log) + "\n", encoding="utf-8")
    assert verify_audit.main([str(later), "--earlier", str(earlier)]) == 0
    assert f"{len(log)} entries, unbroken" in capsys.readouterr().out

    for other in (rewritten(log, 3, actor="somebody else"), log[:2]):
        later.write_text("\n".join(other) + "\n", encoding="utf-8")
        assert verify_audit.main([str(later)]) == 0, "nothing in the copy itself is wrong"
        assert verify_audit.main([str(later), "--earlier", str(earlier)]) == 1
        assert "entry 3 of the earlier copy" in capsys.readouterr().out
