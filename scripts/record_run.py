"""Record one replay of a running Siaga server as a run recording (NDJSON).

Usage, from the repo root, with the server running:

    python3 scripts/record_run.py --api http://localhost:8080 --event <event id> \
        --out frontend/public/data/recorded-run.ndjson --note "..."

It starts a run, reads its SSE stream until the run stops, by itself or after --seconds, and writes
the header line (contracts/schemas/data/recording-header.schema.json) followed by one envelope per
event with `at_ms`, the time since the stream opened. A stream that breaks off is picked up where it
ended. The header names the commit that the server runs. Standard library only. Pass --fixture for a
recording of fixture data: production builds refuse it.
"""

from __future__ import annotations

import argparse
import http.client
import json
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import UTC, datetime

# How often a broken stream is picked up again, and the pause before that.
RECONNECTS = 5
PAUSE_S = 2.0


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def commit() -> str:
    sha = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    dirty = subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], capture_output=True, text=True)
    return sha + ("-dirty" if dirty.stdout.strip() else "")


def post(api: str, path: str, body: dict) -> dict:
    request = urllib.request.Request(
        api + path,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def served_commit(api: str) -> str | None:
    with urllib.request.urlopen(f"{api}/healthz", timeout=30) as response:
        return json.load(response).get("commit")


def events(api: str, run_id: str, after: int | None):
    """Yields (id, event, data) for each SSE event past `after`; comments and retry lines are skipped."""
    headers = {"Accept": "text/event-stream"}
    if after is not None:
        headers["Last-Event-ID"] = str(after)
    request = urllib.request.Request(f"{api}/v1/runs/{run_id}/stream", headers=headers)
    with urllib.request.urlopen(request, timeout=120) as response:
        fields: dict[str, str] = {}
        for raw in response:
            line = raw.decode("utf-8").rstrip("\r\n")
            if line == "":
                if "event" in fields and "data" in fields:
                    yield int(fields["id"]), fields["event"], json.loads(fields["data"])
                fields = {}
            elif not line.startswith(":") and ":" in line:
                key, _, value = line.partition(":")
                value = value.removeprefix(" ")
                fields[key] = fields[key] + "\n" + value if key == "data" and key in fields else value


def without_unfinished_drafts(lines: list[dict]) -> list[dict]:
    """Playback ends with the run, so a draft that was still in the works would stay so for ever."""
    last = {line["data"]["id"]: line["data"]["status"] for line in lines if line["event"] == "draft.updated"}
    return [line for line in lines if line["event"] != "draft.updated" or last[line["data"]["id"]] != "working"]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--api", default="http://localhost:8080")
    parser.add_argument("--event", required=True)
    parser.add_argument("--speed", type=float, default=600)
    parser.add_argument("--alpha", type=float, default=0.05)
    parser.add_argument("--seconds", type=float, help="stop the run after this many seconds")
    parser.add_argument("--out", required=True)
    parser.add_argument("--note", required=True)
    parser.add_argument("--fixture", action="store_true")
    args = parser.parse_args()

    run = post(args.api, "/v1/runs", {"event": args.event, "speed": args.speed, "alpha": args.alpha})
    print(f"recording run {run['id']}", file=sys.stderr)
    header = {
        "kind": "recording",
        "commit": served_commit(args.api) or commit(),
        "generated_at": now_iso(),
        "fixture": args.fixture,
        "event": args.event,
        "run_id": run["id"],
        "speed": args.speed,
        "alpha": args.alpha,
        "recorded_at": now_iso(),
        "note": args.note,
    }
    if args.seconds:
        stop = threading.Timer(args.seconds, post, (args.api, f"/v1/runs/{run['id']}/stop", {}))
        stop.daemon = True
        stop.start()
    started = time.monotonic()
    lines: list[dict] = []
    stopped = False
    for connection in range(RECONNECTS + 1):
        if connection:
            time.sleep(PAUSE_S)
        try:
            for seq, name, data in events(args.api, run["id"], lines[-1]["id"] if lines else None):
                at_ms = round((time.monotonic() - started) * 1000)
                lines.append({"id": seq, "event": name, "data": data, "at_ms": at_ms})
                stopped = name == "run.state" and data.get("status") == "stopped"
                if stopped:
                    break
        except (OSError, http.client.HTTPException) as error:
            print(f"the stream broke off: {error}", file=sys.stderr)
        if stopped:
            break
    lines = without_unfinished_drafts(lines)
    with open(args.out, "w", encoding="utf-8", newline="\n") as out:
        for line in [header, *lines]:
            out.write(json.dumps(line, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"{len(lines)} events from run {run['id']} written to {args.out}", file=sys.stderr)
    if not stopped:
        print("the end of the run is missing: do not publish this recording", file=sys.stderr)
    return 0 if stopped else 1


if __name__ == "__main__":
    sys.exit(main())
