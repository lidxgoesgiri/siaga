"""Write POST /v1/messages bodies for oha -Z, one JSON message per line.

Every line differs (text and sent_at), so the server's per-run deduplication keeps all of them and
"messages sent" can be compared with "decisions stored". oha -Z picks a line at random for every
request, so run.sh writes ten lines per request to keep repeats near 5%. Standard library only.

Usage: python3 loadtest/bodies.py --run-id <uuid> --count <n> --out <file>
"""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

# Short report-like templates of different lengths; the gate's cost depends on text length.
TEMPLATES = [
    "Load test {i}: water is rising on street {s}, three people waiting on a roof",
    "Load test {i}: road {s} closed by a fallen tree, no injuries reported",
    "Load test {i}: shelter at school {s} needs drinking water and blankets for families",
    "Load test {i}: power out in district {s} since the morning",
    "Load test {i}: volunteers are collecting food donations at hall {s}, drop off until 6 pm",
    "Load test {i}: an elderly man with a broken leg needs evacuation near bridge {s}, "
    "the water is too high for a small car and nobody nearby has a boat",
]


def body(run_id: str, i: int, start: datetime) -> str:
    text = TEMPLATES[i % len(TEMPLATES)].format(i=i, s=i % 97 + 1)
    sent_at = (start + timedelta(milliseconds=i)).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    message = {
        "run_id": run_id,
        "source": "loadtest",
        "external_id": f"lt-{i}",
        "text": text,
        "sent_at": sent_at,
    }
    return json.dumps(message, separators=(",", ":"))


def write_bodies(run_id: str, count: int, out: Path) -> None:
    start = datetime.now(UTC).replace(microsecond=0)
    with out.open("w", encoding="utf-8") as f:
        for i in range(count):
            f.write(body(run_id, i, start) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--count", type=int, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    write_bodies(args.run_id, args.count, args.out)


if __name__ == "__main__":
    main()
