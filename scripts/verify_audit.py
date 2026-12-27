"""Check a copy of a run's sealed audit log, without the server that wrote it.

Usage:

    curl -o log.txt <server>/v1/runs/<run id>/audit
    python3 scripts/verify_audit.py log.txt --earlier copy-from-before.txt

Every line is the SHA-256 of an entry and the entry itself, which holds the hash of the entry before
it. So a changed, dropped or moved entry shows in the copy itself. Two things do not: entries that are
missing at the end, and a log that somebody with the database wrote anew. A copy taken before that
shows both. Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path


def read(path: Path) -> list[str]:
    # Not splitlines(): a name in an entry may hold a character that it takes for the end of a line.
    return [line for line in path.read_text(encoding="utf-8").split("\n") if line]


def problem(log: list[str]) -> str | None:
    before = None
    for n, line in enumerate(log, 1):
        digest, _, text = line.partition("  ")
        if hashlib.sha256(text.encode()).hexdigest() != digest:
            return f"entry {n} is not the text that was sealed"
        entry = json.loads(text)
        if (entry["seq"], entry["prev"]) != (n, before):
            return f"entry {n} does not follow the one before it"
        before = digest
    return None if log else "no entries"


def missing(earlier: list[str], log: list[str]) -> str | None:
    n = next((n for n, line in enumerate(earlier, 1) if log[n - 1 : n] != [line]), None)
    return n and f"entry {n} of the earlier copy is not in this log"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("log", type=Path)
    parser.add_argument("--earlier", type=Path, help="an earlier copy of the same log")
    args = parser.parse_args(argv)
    log = read(args.log)
    found = problem(log) or (missing(read(args.earlier), log) if args.earlier else None)
    if found:
        print(f"BROKEN: {found}")
        return 1
    print(f"{len(log)} entries, unbroken; the last hash is {log[-1][:64]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
