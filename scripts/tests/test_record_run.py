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

    def reply(self, body: dict) -> None:
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())

    def do_GET(self) -> None:
        if self.path == "/healthz":
            return self.reply({"status": "ok", "commit": self.commit})
        self.send_response(200)
        self.end_headers()
        seq = 0
        while not self.stopped.is_set() and seq < 200:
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


def record(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, commit: str | None, *extra: str) -> list[dict]:
    handler = type("Handler", (Server,), {"stopped": threading.Event(), "commit": commit})
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    out = tmp_path / "run.ndjson"
    api = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(
        sys, "argv", ["record_run.py", "--api", api, "--event", "e", "--out", str(out), "--note", "n", *extra]
    )
    try:
        assert record_run.main() == 0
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
