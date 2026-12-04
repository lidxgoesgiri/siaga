"""Rust and Python score parity: siaga-cli must reproduce every golden file in data/parity/.

For each data/parity/<name>.json (written by ml/ with Python), runs
    siaga-cli score --model data/models/<model_id>.json --input <texts, one per line>
and compares, message by message, s0, s1 and every class probability with the golden values.
The largest difference must not exceed the file's `tolerance` (1e-5 in production).

siaga-cli score is expected to print one JSON object per input line, in input order, with at
least `s0`, `s1` and `probs` (class probabilities in the model's class order).

Without golden files there is nothing to compare yet: the check says so and passes.
Usage: python3 scripts/ci/check_parity.py [--cli backend/target/release/siaga-cli]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def compare(golden: dict, scored: list[dict]) -> tuple[float, str]:
    """Largest absolute difference and where it occurred."""
    worst, where = 0.0, ""
    if len(scored) != len(golden["messages"]):
        raise ValueError(f"siaga-cli returned {len(scored)} lines for {len(golden['messages'])} messages")
    for gold, got in zip(golden["messages"], scored, strict=True):
        pairs = [("s0", gold["s0"], got["s0"]), ("s1", gold["s1"], got["s1"])]
        if len(got["probs"]) != len(gold["probs"]):
            raise ValueError(f"message {gold['id']}: {len(got['probs'])} probabilities, expected {len(gold['probs'])}")
        pairs += [(f"probs[{i}]", g, r) for i, (g, r) in enumerate(zip(gold["probs"], got["probs"], strict=True))]
        for field, g, r in pairs:
            diff = abs(float(g) - float(r))
            if diff > worst:
                worst, where = diff, f"message {gold['id']} {field}: python {g}, rust {r}"
    return worst, where


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cli", default=str(ROOT / "backend/target/release/siaga-cli"))
    args = parser.parse_args()

    goldens = sorted((ROOT / "data/parity").glob("*.json"))
    if not goldens:
        print("::warning::no golden score files in data/parity/; score parity not checked yet")
        return 0

    failed = False
    for path in goldens:
        golden = json.loads(path.read_text(encoding="utf-8"))
        model = ROOT / "data/models" / f"{golden['model_id']}.json"
        if not model.exists():
            print(f"FAIL {path.name}: model file {model.relative_to(ROOT)} is missing")
            failed = True
            continue
        with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
            for message in golden["messages"]:
                f.write(message["text"].replace("\n", " ") + "\n")
            texts = f.name
        out = subprocess.run(
            [args.cli, "score", "--model", str(model), "--input", texts],
            capture_output=True,
            text=True,
        )
        if out.returncode != 0:
            print(f"FAIL {path.name}: siaga-cli score exited {out.returncode}\n{out.stderr[-2000:]}")
            failed = True
            continue
        scored = [json.loads(line) for line in out.stdout.splitlines() if line.strip()]
        try:
            worst, where = compare(golden, scored)
        except (KeyError, ValueError) as exc:
            print(f"FAIL {path.name}: {exc}")
            failed = True
            continue
        tolerance = float(golden["tolerance"])
        status = "ok  " if worst <= tolerance else "FAIL"
        print(f"{status} {path.name}: {len(scored)} messages, max diff {worst:.3g} (tolerance {tolerance:g})")
        if worst > tolerance:
            print(f"     worst: {where}")
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
