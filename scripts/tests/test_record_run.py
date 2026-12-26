"""Tests for scripts/record_run.py against a small server that streams until it is told to stop."""

from __future__ import annotations

import importlib.util
import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("record_run", ROOT / "scripts/record_run.py")
assert spec and spec.loader
record_run = importlib.util.module_from_spec(spec)
spec.loader.exec_module(record_run)

SERVED = "0123456789abcdef0123456789abcdef01234567"


class Server(BaseHTTPRequestHandler):
    stopped: threading.Event
    commit: str | None
    drafts: tuple[dict, ...] = ()
    # A stream breaks off after this many events, except for a client that says where to go on.
    breaks_after: int | None = None
    resumes = True

    def reply(self, body: dict) -> None:
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())

    def do_GET(self) -> None:
        if self.path == "/healthz":
            return self.reply({"status": "ok", "commit": self.commit})
        self.send_response(200)
        self.end_headers()
        after = self.headers.get("Last-Event-ID")
        seq = int(after or 0)
        for draft in self.drafts if after is None else ():
            seq += 1
            self.send(seq, "draft.updated", draft)
        while not self.stopped.is_set() and seq < 200:
            if seq == self.breaks_after and not (after and self.resumes):
                return
            seq += 1
            self.send(seq, "message.ingested", {"n": seq})
            time.sleep(0.05)
        self.send(seq + 1, "run.state", {"status": "stopped"})

    def do_POST(self) -> None:
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path == "/v1/runs/r1/stop":
            self.stopped.set()
        self.reply({"id": "r1"})

    def send(self, seq: int, event: str, data: dict) -> None:
        self.wfile.write(f"id: {seq}\nevent: {event}\ndata: {json.dumps(data)}\n\n".encode())

    def log_message(self, *args: object) -> None:
        pass


def record(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, commit: str | None, *extra: str, code: int = 0, **server_is: object
) -> list[dict]:
    handler = type("Handler", (Server,), {"stopped": threading.Event(), "commit": commit, **server_is})
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    out = tmp_path / "run.ndjson"
    api = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(
        sys, "argv", ["record_run.py", "--api", api, "--event", "e", "--out", str(out), "--note", "n", *extra]
    )
    try:
        assert record_run.main() == code
    finally:
        server.shutdown()
    return [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]


def test_stops_the_run_after_the_given_seconds_and_records_its_end(tmp_path, monkeypatch) -> None:
    lines = record(tmp_path, monkeypatch, SERVED, "--seconds", "0.5")
    assert lines[-1]["data"] == {"status": "stopped"}
    assert 400 <= lines[-1]["at_ms"] < 5000
    assert len(lines) < 100


def test_names_the_commit_that_the_server_runs(tmp_path, monkeypatch) -> None:
    assert record(tmp_path, monkeypatch, SERVED, "--seconds", "0.1")[0]["commit"] == SERVED
    # A server built without a commit was built from this checkout.
    assert record(tmp_path, monkeypatch, None, "--seconds", "0.1")[0]["commit"] == record_run.commit()


def test_names_the_run_while_it_records(tmp_path, monkeypatch, capsys) -> None:
    said: list[str] = []
    events = record_run.events

    def listen(*args: object):
        said.append(capsys.readouterr().err)
        yield from events(*args)

    monkeypatch.setattr(record_run, "events", listen)
    record(tmp_path, monkeypatch, SERVED, "--seconds", "0.1")
    assert said == ["recording run r1\n"]


def test_leaves_out_a_draft_that_was_still_in_the_works(tmp_path, monkeypatch) -> None:
    # Playback ends with the run, so such a draft would never get finished.
    drafts = (
        {"id": "a", "status": "working"},
        {"id": "b", "status": "working"},
        {"id": "a", "status": "ready"},
    )
    lines = record(tmp_path, monkeypatch, SERVED, "--seconds", "0.1", drafts=drafts)
    kept = [line["data"] for line in lines if line["event"] == "draft.updated"]
    assert kept == [drafts[0], drafts[2]]


def test_goes_on_where_a_broken_stream_ended(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(record_run, "PAUSE_S", 0)
    lines = record(tmp_path, monkeypatch, SERVED, "--seconds", "0.5", breaks_after=3)
    assert [line["id"] for line in lines[1:]] == list(range(1, len(lines)))
    assert len(lines) > 6
    assert lines[-1]["data"] == {"status": "stopped"}


def test_says_when_the_end_of_the_run_is_missing(tmp_path, monkeypatch, capsys) -> None:
    monkeypatch.setattr(record_run, "PAUSE_S", 0)
    lines = record(tmp_path, monkeypatch, SERVED, code=1, breaks_after=3, resumes=False)
    assert [line["id"] for line in lines[1:]] == [1, 2, 3]
    assert "the end of the run is missing" in capsys.readouterr().err
