"""`siaga-eval`: the evaluation entry point behind `make eval`.

    uv run siaga-eval download        # HumAID into data/raw/humaid (not committed)
    uv run siaga-eval stats           # data/events.json and data/stats/<event>.json
    uv run siaga-eval run             # models, calibration, leave-one-event-out, hero, parity
    uv run siaga-eval queue-order     # eval/results/queue_order.json: what a dispatcher meets first
    uv run siaga-eval desk-labels     # eval/results/desk_labels.json: how many labels a desk's own model needs
    uv run siaga-eval tables          # eval/results/README_TABLES.md and README.md's tables
    uv run siaga-eval tables --check  # fail when either differs from the result files
    uv run siaga-eval check           # recompute every tau from the committed calibration scores
    uv run siaga-eval compact         # one-line JSON for replay corpora and calibration scores
    uv run siaga-eval b2              # LLM-only baseline (ADAPTION_API_KEY, or a Gemini, Groq or OpenRouter key)
    uv run siaga-eval siaga-llm       # B4 with LLM promotion on B2's sample (same key, the server's model)
    uv run siaga-eval status          # eval/results/baselines_status.json alone (no LLM call)
    uv run siaga-eval lockbox --confirm   # once, after the protocol is final
    uv run siaga-eval desk labels.csv --out ../desk-data   # a model from a desk's own labels alone

With no command it runs download, stats, run, queue-order and tables (what `make eval` does).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

USAGE_ERROR = 2


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="siaga-eval", description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("download")
    sub.add_parser("stats")
    run = sub.add_parser("run")
    run.add_argument("--allow-unregistered", action="store_true", help="development only")
    sub.add_parser("queue-order")
    sub.add_parser("desk-labels")
    tab = sub.add_parser("tables")
    tab.add_argument("--check", action="store_true", help="compare instead of writing")
    sub.add_parser("check")
    sub.add_parser("b2")
    sub.add_parser("siaga-llm")
    sub.add_parser("status")
    lock = sub.add_parser("lockbox")
    lock.add_argument("--confirm", action="store_true")
    own = sub.add_parser("desk")
    own.add_argument("labels", type=Path, help="CSV with a column named message and one named type")
    own.add_argument("--out", type=Path, required=True, help="folder for SIAGA_DATA_DIR")
    sub.add_parser("compact")
    sub.add_parser("all")
    args = parser.parse_args(sys.argv[1:] if argv is None else argv)

    from . import desk, desk_labels, humaid, pipeline, queue_order, tables
    from .provenance import Provenance

    command = args.command or "all"
    if command in ("download", "all") and (command == "download" or not humaid.list_events_safe()):
        print(f"HumAID revision {humaid.download()}", file=sys.stderr)
    if command in ("stats", "all"):
        pipeline.write_stats(Provenance.capture(repo=pipeline.paths.REPO_ROOT))
    if command in ("run", "all"):
        pipeline.run(allow_unregistered=getattr(args, "allow_unregistered", False))
    if command in ("queue-order", "all"):
        queue_order.run()
    if command == "desk-labels":
        desk_labels.run()
    if command == "tables" and args.check:
        problems = tables.check()
        for p in problems:
            print(p, file=sys.stderr)
        return 1 if problems else 0
    if command in ("tables", "all"):
        tables.write()
    if command == "check":
        problems = pipeline.check_calibration()
        for p in problems:
            print(p, file=sys.stderr)
        return 1 if problems else 0
    if command == "compact":
        print(f"rewrote {pipeline.compact_large_files()} file(s)", file=sys.stderr)
    if command == "b2":
        pipeline.run_b2()
    if command == "siaga-llm":
        pipeline.run_siaga_llm()
    if command == "status":
        pipeline.write_baselines_status()
    if command == "lockbox":
        pipeline.run_lockbox(confirm=args.confirm)
    if command == "desk":
        desk.run(args.labels, args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
