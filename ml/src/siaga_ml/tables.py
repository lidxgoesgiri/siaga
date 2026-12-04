"""README tables, generated from the committed result files (never typed by hand).

Writes eval/results/README_TABLES.md. Every number in it is read from eval/results/*.json and
the commit of each source file is printed under its table.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from . import paths

OUT = paths.RESULTS_DIR / "README_TABLES.md"
A = "\N{GREEK SMALL LETTER ALPHA}"


def pct(v: float | None, digits: int = 1) -> str:
    return "n/a" if v is None else f"{100 * v:.{digits}f}%"


def ci(row: dict[str, Any]) -> str:
    if row["fnr"] is None:
        return "n/a"
    return f"{pct(row['fnr'])} [{pct(row['fnr_ci_low'])}, {pct(row['fnr_ci_high'])}]"


def method_name(row: dict[str, Any]) -> str:
    alpha = f" at {A} = {row['alpha']:.0%}" if row["alpha"] is not None else ""
    return row["label"] + alpha


def load(name: str) -> dict[str, Any] | None:
    path = paths.RESULTS_DIR / name
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def source(doc: dict[str, Any], name: str) -> str:
    return f"_Source: `eval/results/{name}`, commit `{doc['commit'][:12]}`, generated {doc['generated_at']}._"


def precision_of(doc: dict[str, Any], row: dict[str, Any]) -> str:
    for p in doc.get("precision", []):
        if p["method"] == row["method"] and p["alpha"] == row["alpha"] and p["target"] == row["target"]:
            return pct(p["precision"])
    return "n/a"


def in_distribution_table(doc: dict[str, Any]) -> list[str]:
    lines = [
        "### In-distribution (test split of the 18 non-lockbox events)",
        "",
        "| Method | Missed P0 (95% CI) | Missed requests (95% CI) | Read by people | P0 share of queue |",
        "|---|---|---|---|---|",
    ]
    rows = {(r["method"], r["alpha"], r["target"]): r for r in doc["results"]}
    for r in doc["results"]:
        if r["target"] != "p0":
            continue
        req = rows.get((r["method"], r["alpha"], "requests"))
        lines.append(
            f"| {method_name(r)} | {ci(r)} | {ci(req) if req else 'n/a'} | {pct(r['read_share'])} "
            f"| {precision_of(doc, r)} |"
        )
    c = doc["classification"]
    lines += [
        "",
        f"Classifier on the same test split: macro-F1 {c['macro_f1']:.3f}, accuracy {c['accuracy']:.3f} "
        f"(10 HumAID classes, n = {r['n_messages']}).",
        "",
        source(doc, "in_distribution.json"),
    ]
    return lines


def loeo_table(doc: dict[str, Any], details: dict[str, Any] | None, status: dict[str, Any] | None) -> list[str]:
    n_events = len(doc["events"])
    lines = [
        f"### Leave-one-event-out ({n_events} events, each held out once; lockbox `{doc['lockbox_event']}` excluded)",
        "",
        f"| Method | Missed P0, pooled (95% CI) | Events above {A} "
        "| Missed requests, pooled (95% CI) | Read by people |",
        "|---|---|---|---|---|",
    ]
    rows = {(r["method"], r["alpha"], r["target"]): r for r in doc["results"]}
    for r in doc["results"]:
        if r["target"] != "p0":
            continue
        req = rows.get((r["method"], r["alpha"], "requests"))
        viol = "n/a" if r["violations"] is None else f"{r['violations']} of {r['n_events']}"
        lines.append(f"| {method_name(r)} | {ci(r)} | {viol} | {ci(req) if req else 'n/a'} | {pct(r['read_share'])} |")
    if status:
        for key, b in status["baselines"].items():
            if b["status"] != "run":
                lines.append(f"| {b['id']} ({key}) | not run | | | |")
    lines += ["", source(doc, "loeo.json")]
    if status:
        reasons = {b["reason"] for b in status["baselines"].values() if b["status"] != "run"}
        lines += [""] + [f"Not run: {r}" for r in sorted(reasons)]
    return lines


def per_event_table(doc: dict[str, Any], alpha: float) -> list[str]:
    row = next(r for r in doc["results"] if r["method"] == "siaga" and r["alpha"] == alpha and r["target"] == "p0")
    lines = [
        f"### Siaga at {A} = {alpha:.0%}, per held-out event (P0)",
        "",
        f"| Event | Messages | P0 | Missed P0 (95% CI) | Above {A} | Read by people |",
        "|---|---|---|---|---|---|",
    ]
    for e in sorted(row["per_event"], key=lambda e: e["event"]):
        above = "n/a" if e["fnr"] is None else ("yes" if e["fnr"] > alpha else "no")
        lines.append(
            f"| `{e['event']}` | {e['n_messages']} | {e['n_positive']} | {ci(e)} | {above} | {pct(e['read_share'])} |"
        )
    lines += ["", source(doc, "loeo.json")]
    return lines


def lockbox_table(doc: dict[str, Any]) -> list[str]:
    lines = [
        f"### Lockbox `{doc['lockbox_event']}` (opened once, protocol commit `{doc['protocol_commit'][:12]}`)",
        "",
        "| Method | Missed P0 (95% CI) | Missed requests (95% CI) | Read by people |",
        "|---|---|---|---|",
    ]
    rows = {(r["method"], r["alpha"], r["target"]): r for r in doc["results"]}
    for r in doc["results"]:
        if r["target"] == "p0":
            req = rows.get((r["method"], r["alpha"], "requests"))
            lines.append(f"| {method_name(r)} | {ci(r)} | {ci(req) if req else 'n/a'} | {pct(r['read_share'])} |")
    lines += ["", source(doc, "lockbox.json")]
    return lines


def render() -> str:
    parts: list[list[str]] = [
        [
            "<!-- Generated by `uv run siaga-eval tables` (ml/src/siaga_ml/tables.py). Do not edit by hand. -->",
            "",
            "## Evaluation results",
            "",
            "Missed = share of positives the gate sends to the low-priority summary (false negative rate), "
            "with 95% Clopper-Pearson intervals. Read by people = share of all messages sent to the queue. "
            "The guarantee covers in-distribution data only; leave-one-event-out shows what happens on a new "
            "disaster.",
        ]
    ]
    ind = load("in_distribution.json")
    loeo = load("loeo.json")
    status = load("baselines_status.json")
    if ind:
        parts.append(in_distribution_table(ind))
    if loeo:
        parts.append(loeo_table(loeo, load("loeo_details.json"), status))
        parts.append(per_event_table(loeo, 0.05))
    lock = load("lockbox.json")
    if lock:
        parts.append(lockbox_table(lock))
    return "\n\n".join("\n".join(p) for p in parts) + "\n"


def write(out: Path = OUT) -> str:
    text = render()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    return text
