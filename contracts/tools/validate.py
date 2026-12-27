# /// script
# requires-python = ">=3.12"
# dependencies = [
#   "jsonschema[format-nongpl]>=4.23",
#   "referencing>=0.35",
# ]
# ///
"""Validate every committed JSON and NDJSON data file against the Siaga contracts.

Usage, from the repo root:

    uv run contracts/tools/validate.py               # all files listed by contracts/schema-map.json
    uv run contracts/tools/validate.py --production  # also refuse fixtures and -dirty commits
    uv run contracts/tools/validate.py path/a.json   # only the given files

Which schema applies to a file is decided by contracts/schema-map.json (first matching rule).
Besides JSON Schema, a few invariants that a schema cannot express are checked here, such as
array lengths that must agree and counts that must add up.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime
from itertools import pairwise
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import best_match
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

REPO_ROOT = Path(__file__).resolve().parents[2]
CONNECT_STATE_EVENTS = {"run.state", "llm.state", "queue.snapshot", "guarantee.updated"}
CONTRACTS = REPO_ROOT / "contracts"
SCHEMAS = CONTRACTS / "schemas"
SCHEMA_MAP = CONTRACTS / "schema-map.json"
ID_BASE = "https://siaga.invalid/contracts/schemas/"
FLOAT_TOLERANCE = 1e-9
TWITTER_EPOCH_MS = 1288834974657


@dataclass(frozen=True)
class Rule:
    glob: str
    schema: str
    lines: str | None
    examples: bool
    pattern: re.Pattern[str]


@dataclass
class Report:
    checked: int = 0
    errors: list[str] | None = None

    def __post_init__(self) -> None:
        self.errors = []

    def fail(self, path: str, message: str) -> None:
        assert self.errors is not None
        self.errors.append(f"{path}: {message}")


def glob_to_regex(glob: str) -> re.Pattern[str]:
    """Translate a path glob: ** spans folders, * and ? stay within one folder."""
    out = []
    i = 0
    while i < len(glob):
        if glob.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif glob[i] == "*":
            out.append("[^/]*")
            i += 1
        elif glob[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(glob[i]))
            i += 1
    return re.compile("^" + "".join(out) + "$")


def load_registry() -> tuple[Registry, dict[str, dict[str, Any]]]:
    """Load every schema, check it against the 2020-12 metaschema and its $id against its path."""
    registry: Registry = Registry()
    schemas: dict[str, dict[str, Any]] = {}
    for file in sorted(SCHEMAS.rglob("*.schema.json")):
        rel = file.relative_to(SCHEMAS).as_posix()
        schema = json.loads(file.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(schema)
        expected_id = ID_BASE + rel
        if schema.get("$id") != expected_id:
            raise SystemExit(f"{file}: $id must be {expected_id}")
        registry = registry.with_resource(expected_id, Resource.from_contents(schema, DRAFT202012))
        schemas[rel] = schema
    return registry, schemas


def load_rules() -> tuple[list[str], list[str], list[Rule]]:
    raw = json.loads(SCHEMA_MAP.read_text(encoding="utf-8"))
    rules = [
        Rule(
            glob=r["glob"],
            schema=r["schema"],
            lines=r.get("lines"),
            examples=bool(r.get("examples", False)),
            pattern=glob_to_regex(r["glob"]),
        )
        for r in raw["rules"]
    ]
    return raw["roots"], raw["production_roots"], rules


def candidate_files(roots: Iterable[str]) -> list[str]:
    """Tracked and untracked-but-not-ignored JSON/NDJSON files under the roots."""
    try:
        listed = subprocess.run(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard", "--", *roots],
            cwd=REPO_ROOT,
            check=True,
            capture_output=True,
            text=True,
        ).stdout.splitlines()
    except (OSError, subprocess.CalledProcessError):
        listed = [
            p.relative_to(REPO_ROOT).as_posix() for root in roots for p in (REPO_ROOT / root).rglob("*") if p.is_file()
        ]
    files = {p for p in listed if p.endswith((".json", ".ndjson")) and (REPO_ROOT / p).is_file()}
    return sorted(files)


def match_rule(path: str, rules: list[Rule]) -> Rule | None:
    return next((r for r in rules if r.pattern.match(path)), None)


def validator_for(schema_rel: str, registry: Registry) -> Draft202012Validator:
    resolved = registry.contents(ID_BASE + schema_rel)
    return Draft202012Validator(resolved, registry=registry, format_checker=FormatChecker())


def schema_errors(instance: Any, validator: Draft202012Validator) -> list[str]:
    errors = sorted(validator.iter_errors(instance), key=lambda e: [str(p) for p in e.absolute_path])
    out = []
    for top in errors[:20]:
        e = best_match([top])  # inside oneOf/anyOf, report the most relevant branch error
        where = "/".join(str(p) for p in e.absolute_path) or "(root)"
        message = e.message if len(e.message) <= 300 else e.message[:297] + "..."
        out.append(f"{where}: {message}")
    if len(errors) > 20:
        out.append(f"... and {len(errors) - 20} more")
    return out


# ---------------------------------------------------------------- invariants


def close(a: float, b: float, tol: float = 1e-6) -> bool:
    return abs(a - b) <= tol


def inv_event_stats(doc: dict[str, Any]) -> list[str]:
    errs = []
    n_hours = len(doc["hour_labels"])
    if len(doc["per_hour"]) != n_hours or len(doc["per_hour_p0"]) != n_hours:
        errs.append("hour_labels, per_hour and per_hour_p0 must have the same length")
    if sum(doc["per_hour"]) != doc["n_labeled"]:
        errs.append("per_hour must sum to n_labeled")
    if sum(doc["per_hour_p0"]) != doc["n_p0"]:
        errs.append("per_hour_p0 must sum to n_p0")
    if len(doc["p0_t"]) != doc["n_p0"]:
        errs.append("p0_t must hold one time per P0 tweet (n_p0)")
    if doc["p0_t"] != sorted(doc["p0_t"]):
        errs.append("p0_t must be ascending")
    if sum(doc["per_class"].values()) != doc["n_labeled"]:
        errs.append("per_class must sum to n_labeled")
    p0 = sum(doc["per_class"][c] for c in P0_CLASSES)
    if p0 != doc["n_p0"]:
        errs.append("n_p0 must equal the P0 classes in per_class")
    if not close(doc["share_p0"], doc["n_p0"] / doc["n_labeled"]):
        errs.append("share_p0 must equal n_p0 / n_labeled")
    if any(b < a for a, b in zip(doc["per_hour_p0"], doc["per_hour"], strict=False)):
        errs.append("per_hour_p0 cannot exceed per_hour")
    hours = [parse_ts(h) for h in doc["hour_labels"]]
    if any((b - a).total_seconds() != 3600 for a, b in pairwise(hours)):
        errs.append("hour_labels must be consecutive hours")
    if parse_ts(doc["end_at"]) < parse_ts(doc["start_at"]):
        errs.append("end_at is before start_at")
    return errs


def inv_calibration(doc: dict[str, Any]) -> list[str]:
    errs = []
    for score, h in doc["histograms"].items():
        bins = len(h["bin_edges"]) - 1
        if len(h["positive"]) != bins or len(h["negative"]) != bins:
            errs.append(f"histograms.{score}: counts need len(bin_edges) - 1 items")
        if h["bin_edges"] != sorted(h["bin_edges"]):
            errs.append(f"histograms.{score}: bin_edges must ascend")
    seen = {(e["score"], e["alpha"]) for e in doc["entries"]}
    want = {(s, a) for s in ("s0", "s1") for a in doc["alphas"]}
    if seen != want or len(doc["entries"]) != len(want):
        errs.append("entries must hold exactly one entry per alpha and score")
    for e in doc["entries"]:
        where = f"entries[{e['score']}@{e['alpha']}]"
        errs.extend(entry_errors(e, where))
        if not close(e["delta"], doc["delta"] / 2, 1e-12):
            errs.append(f"{where}: delta must be the file's delta / 2")
    return errs


def entry_errors(e: dict[str, Any], where: str) -> list[str]:
    errs = []
    nullable = ("tau", "k", "ucb", "read_share")
    if e["certifiable"]:
        if any(e[f] is None for f in nullable) or e["reason"] is not None:
            errs.append(f"{where}: a certifiable entry needs tau, k, ucb, read_share and no reason")
        elif e["ucb"] > e["alpha"] + FLOAT_TOLERANCE:
            errs.append(f"{where}: ucb exceeds alpha")
        elif e["k"] > e["n"]:
            errs.append(f"{where}: k exceeds n")
    elif any(e[f] is not None for f in nullable) or e["reason"] is None:
        errs.append(f"{where}: an uncertifiable entry has null tau, k, ucb, read_share and a reason")
    return errs


def inv_model(doc: dict[str, Any]) -> list[str]:
    errs = []
    dim = doc["embedding"]["dim"]
    if any(len(row) != dim for row in doc["coef"]):
        errs.append("every coef row needs embedding.dim weights")
    if doc["scaler"] is not None and (len(doc["scaler"]["mean"]) != dim or len(doc["scaler"]["scale"]) != dim):
        errs.append("scaler mean and scale need embedding.dim items")
    classes = set(doc["classes"])
    if not set(doc["p0_classes"]) <= classes or doc["requests_class"] not in classes:
        errs.append("p0_classes and requests_class must be among classes")
    if doc["held_out"] is not None and doc["held_out"] in doc["trained_on"]:
        errs.append("held_out event cannot be in trained_on")
    if doc["model_id"] != "final" and doc["model_id"] != f"loeo-{doc['held_out']}":
        errs.append("a loeo model_id must be loeo-<held_out>")
    return errs


def inv_hero(doc: dict[str, Any]) -> list[str]:
    errs = []
    if doc["tau0"] is None and doc["tau1"] is None:
        errs.append("at least one of tau0 and tau1 must be set")
    for i, m in enumerate(doc["messages"]):
        if m["passed"] != (m["g"] >= 1):
            errs.append(f"messages[{i}]: passed must equal g >= 1")
        if m["is_p0"] != (m["label"] in P0_CLASSES):
            errs.append(f"messages[{i}]: is_p0 must match label")
        if m["s1"] > m["s0"] + FLOAT_TOLERANCE:
            errs.append(f"messages[{i}]: s1 cannot exceed s0 (s0 includes the requests class)")
    return errs


def snowflake_ms(tweet_id: str) -> int:
    """Unix milliseconds encoded in a tweet id (ids after November 2010)."""
    return (int(tweet_id) >> 22) + TWITTER_EPOCH_MS


def parse_ts(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def inv_replay(doc: dict[str, Any]) -> list[str]:
    errs = []
    ts = [m["t"] for m in doc["messages"]]
    if ts != sorted(ts):
        errs.append("messages must be in time order (t non-decreasing)")
    start_ms = parse_ts(doc["start_at"]).timestamp() * 1000
    for i, m in enumerate(doc["messages"]):
        if m["is_p0"] != (m["label"] in P0_CLASSES):
            errs.append(f"messages[{i}]: is_p0 must match label")
            break
        if abs((snowflake_ms(m["id"]) - start_ms) / 1000 - m["t"]) > 0.001:
            errs.append(f"messages[{i}]: t must be the tweet id timestamp minus start_at")
            break
    return errs


def inv_loeo(doc: dict[str, Any]) -> list[str]:
    errs = []
    for i, r in enumerate(doc["results"]):
        where = f"results[{i}] {r['method']}"
        if r["n_missed"] > r["n_positive"]:
            errs.append(f"{where}: n_missed exceeds n_positive")
        if r["n_positive"] > 0 and r["fnr"] is not None:
            if not close(r["fnr"], r["n_missed"] / r["n_positive"]):
                errs.append(f"{where}: fnr must equal n_missed / n_positive")
            low, high = r["fnr_ci_low"], r["fnr_ci_high"]
            if low is None or high is None or not (low <= r["fnr"] <= high):
                errs.append(f"{where}: needs fnr_ci_low <= fnr <= fnr_ci_high")
        if (r["alpha"] is None) != (r["violations"] is None):
            errs.append(f"{where}: violations is null exactly when alpha is null")
        per_event = r["per_event"]
        if per_event and len(per_event) != r["n_events"]:
            errs.append(f"{where}: per_event needs n_events items")
        for key in ("n_messages", "n_positive", "n_missed") if per_event else ():
            if sum(e[key] for e in per_event) != r[key]:
                errs.append(f"{where}: {key} must be the sum over per_event")
        if per_event and r["alpha"] is not None:
            over = sum(1 for e in per_event if e["fnr"] is not None and e["fnr"] > r["alpha"])
            if over != r["violations"]:
                errs.append(f"{where}: violations must count per_event fnr above alpha ({over})")
    return errs


def inv_catalog(doc: dict[str, Any]) -> list[str]:
    errs = []
    for e in doc["events"]:
        b = e["bbox"]
        if not (b["min_lat"] < b["max_lat"] and b["min_lon"] < b["max_lon"]):
            errs.append(f"{e['id']}: bbox min values must be below max values")
    ids = [e["id"] for e in doc["events"]]
    if len(ids) != len(set(ids)):
        errs.append("event ids must be unique")
    return errs


def inv_loadtest(doc: dict[str, Any]) -> list[str]:
    errs = []
    if not (doc["p50_ms"] <= doc["p95_ms"] <= doc["p99_ms"]):
        errs.append("needs p50_ms <= p95_ms <= p99_ms")
    if doc["n_errors"] > doc["n_requests"]:
        errs.append("n_errors exceeds n_requests")
    return errs


def inv_golden(doc: dict[str, Any]) -> list[str]:
    errs = []
    for i, m in enumerate(doc["messages"]):
        if not close(sum(m["probs"]), 1.0, 1e-5):
            errs.append(f"messages[{i}]: probs must sum to 1")
        if m["s1"] > m["s0"] + FLOAT_TOLERANCE:
            errs.append(f"messages[{i}]: s1 cannot exceed s0")
    return errs


def option_errors(options: list[dict[str, Any]], where: str) -> list[str]:
    errs = []
    for o in options:
        entries = o["entries"]
        if [e["score"] for e in entries] != ["s0", "s1"]:
            errs.append(f"{where} alpha {o['alpha']}: entries must be s0 then s1")
        if any(e["alpha"] != o["alpha"] for e in entries):
            errs.append(f"{where} alpha {o['alpha']}: entries must be at the option's alpha")
        if o["selectable"] != any(e["certifiable"] for e in entries):
            errs.append(f"{where} alpha {o['alpha']}: selectable means at least one certifiable entry")
        if o["selectable"] == (o["reason"] is not None):
            errs.append(f"{where} alpha {o['alpha']}: reason is set exactly when not selectable")
        for e in entries:
            errs.extend(entry_errors(e, f"{where} alpha {o['alpha']} {e['score']}"))
    return errs


def inv_event_list(doc: dict[str, Any]) -> list[str]:
    return [e for ev in doc["events"] for e in option_errors(ev["alpha_options"], ev["id"])]


def inv_run_state(doc: dict[str, Any]) -> list[str]:
    agents = doc.get("agents", {"decided": 0, "corrected": 0})
    return ["corrected drafts are among the decided ones"] if agents["corrected"] > agents["decided"] else []


def inv_run(doc: dict[str, Any]) -> list[str]:
    errs = option_errors(doc["alpha_options"], "alpha_options") + inv_run_state(doc)
    if not any(o["alpha"] == doc["alpha"] and o["selectable"] for o in doc["alpha_options"]):
        errs.append("alpha must be one of the selectable alpha_options")
    if parse_ts(doc["expires_at"]) <= parse_ts(doc["created_at"]):
        errs.append("expires_at must be after created_at")
    return errs


def place(card: dict[str, Any]) -> tuple[bool, float, str]:
    """Where a card stands in the queue: a likely request for help before every other card, then by
    s0, raised to 0.5 when the LLM promoted the card or called it urgent, then the oldest first."""
    called_high = card["extraction"] is not None and card["extraction"]["urgency"] == "high"
    priority = max(card["s0"], 0.5 if card["promoted"] or called_high else 0.0)
    return card["s1"] < 0.5, -priority, card["received_at"]


def inv_queue(doc: dict[str, Any]) -> list[str]:
    errs = []
    if sum(doc["summary"]["by_class"].values()) != doc["summary"]["total"]:
        errs.append("summary.total must be the sum of summary.by_class")
    if len(doc["cards"]) + doc["summary"]["total"] > doc["decided"]:
        errs.append("cards plus summary cannot exceed decided")
    if any(not c["audit"] for c in doc["audit"]):
        errs.append("every card in audit has audit: true")
    order = [place(c) for c in doc["cards"]]
    if order != sorted(order):
        errs.append("cards are ordered requests for help first, then most urgent first, then oldest first")
    return errs


def inv_guarantee(doc: dict[str, Any]) -> list[str]:
    errs = []
    if [g["score"] for g in doc["guarantees"]] != ["s0", "s1"]:
        errs.append("guarantees must be s0 then s1")
    for g in doc["guarantees"]:
        if g["alpha"] != doc["alpha"] or not close(g["delta"], doc["delta"] / 2, 1e-12):
            errs.append(f"{g['score']}: alpha must match and delta must be the overall delta / 2")
        if g["running_missed"] > g["running_n"]:
            errs.append(f"{g['score']}: running_missed exceeds running_n")
        if g["alarm"] != (g["fnr_lcb"] is not None and g["fnr_lcb"] > g["alpha"]):
            errs.append(f"{g['score']}: alarm must equal fnr_lcb > alpha")
        if g["active"] and (g["tau"] is None or g["ucb"] is None or g["ucb"] > g["alpha"] + FLOAT_TOLERANCE):
            errs.append(f"{g['score']}: an active guarantee has tau and ucb <= alpha")
    if doc["decided"] and (doc["read_share"] is None or not close(doc["read_share"], doc["queued"] / doc["decided"])):
        errs.append("read_share must be queued / decided")
    return errs


def inv_incident(doc: dict[str, Any]) -> list[str]:
    errs = []
    if doc["count"] > len(doc["message_ids"]):
        errs.append("count cannot exceed the number of message_ids")
    if doc["priority"] == "normal" and doc["open_urgent"] > 0:
        errs.append("a normal incident has no open urgent cards")
    if parse_ts(doc["last_at"]) < parse_ts(doc["first_at"]):
        errs.append("last_at is before first_at")
    return errs


def inv_draft(doc: dict[str, Any]) -> list[str]:
    errs = []
    cited = sum(r["quote"] is not None for r in doc["reports"])
    written = [doc["author"], doc["team"], doc["summary"]]
    if doc["status"] in ("ready", "approved", "dismissed"):
        if None in written or not cited:
            errs.append("a finished draft has an author, a team, a summary and a cited report")
    elif written != [None] * 3 or cited:
        errs.append("a draft in the works, or one with nothing to assign, claims nothing yet")
    if "objection" in doc and doc["author"] != "agent":
        errs.append("a reviewer objects to an agent's draft only")
    if (doc["decided_at"] is None) != (doc["status"] not in ("approved", "dismissed")):
        errs.append("decided_at is set exactly when a person decided")
    if (doc["model"] is None) != (doc["origin"] is None) or (doc["author"] == "agent" and doc["model"] is None):
        errs.append("model and origin come together, and an agent's draft has both")
    times = [parse_ts(s["at"]) for s in doc["steps"]]
    if times != sorted(times):
        errs.append("steps are in order of time")
    return errs


def inv_team_board(doc: dict[str, Any]) -> list[str]:
    errs = []
    for a in doc["assignments"]:
        if (a["state"] == "new") != (a["state_at"] is None):
            errs.append(f"{a['id']}: state_at is set exactly when the team has answered")
        if a["state_at"] is not None and parse_ts(a["state_at"]) < parse_ts(a["assigned_at"]):
            errs.append(f"{a['id']}: a team answers after the desk has assigned")
    times = [parse_ts(a["assigned_at"]) for a in doc["assignments"]]
    if times != sorted(times, reverse=True):
        errs.append("assignments are ordered newest first")
    return errs


P0_CLASSES = ("requests_or_urgent_needs", "injured_or_dead_people", "missing_or_found_people")

INVARIANTS: dict[str, Callable[[dict[str, Any]], list[str]]] = {
    "data/event-stats.schema.json": inv_event_stats,
    "data/calibration.schema.json": inv_calibration,
    "data/classifier-model.schema.json": inv_model,
    "data/hero-sample.schema.json": inv_hero,
    "data/replay-corpus.schema.json": inv_replay,
    "data/loeo-results.schema.json": inv_loeo,
    "data/event-catalog.schema.json": inv_catalog,
    "data/loadtest.schema.json": inv_loadtest,
    "data/golden-scores.schema.json": inv_golden,
    "api/event-list.schema.json": inv_event_list,
    "api/run.schema.json": inv_run,
    "api/run-list.schema.json": lambda doc: [e for r in doc["runs"] for e in inv_run(r)],
    "api/incident-list.schema.json": lambda doc: [e for i in doc["incidents"] for e in inv_incident(i)],
    "sse/queue-snapshot.schema.json": inv_queue,
    "sse/guarantee-updated.schema.json": inv_guarantee,
    "sse/incident-upserted.schema.json": inv_incident,
    "sse/run-state.schema.json": inv_run_state,
    "sse/draft-updated.schema.json": inv_draft,
    "api/draft-list.schema.json": lambda doc: [e for d in doc["drafts"] for e in inv_draft(d)],
    "api/team-board.schema.json": inv_team_board,
}


# ---------------------------------------------------------------- file checks


def check_document(path: str, doc: Any, schema_rel: str, registry: Registry, report: Report) -> None:
    errs = schema_errors(doc, validator_for(schema_rel, registry))
    if not errs and schema_rel in INVARIANTS:
        errs = INVARIANTS[schema_rel](doc)
    for e in errs:
        report.fail(path, f"[{schema_rel}] {e}")


def check_ndjson(path: str, text: str, rule: Rule, registry: Registry, report: Report) -> Any:
    lines = [(n, line) for n, line in enumerate(text.splitlines(), start=1) if line.strip()]
    if not lines:
        report.fail(path, "empty NDJSON file")
        return None
    parsed = []
    for n, line in lines:
        try:
            parsed.append((n, json.loads(line)))
        except json.JSONDecodeError as exc:
            report.fail(path, f"line {n}: invalid JSON ({exc.msg})")
            return None
    header = parsed[0][1]
    check_document(f"{path}:{parsed[0][0]}", header, rule.schema, registry, report)
    assert rule.lines is not None
    line_validator = validator_for(rule.lines, registry)
    payloads = envelope_payload_schemas(rule.lines, registry)
    last_id = 0
    for n, obj in parsed[1:]:
        errors = schema_errors(obj, line_validator)
        target = rule.lines
        if errors and isinstance(obj, dict) and obj.get("event") in payloads:
            # Name the payload schema of this event instead of every branch of the oneOf.
            target = payloads[obj["event"]]
            errors = [f"data/{e}" for e in schema_errors(obj.get("data"), validator_for(target, registry))] or errors
        if not errors and obj.get("event") in payloads and payloads[obj["event"]] in INVARIANTS:
            target = payloads[obj["event"]]
            errors = [f"data: {e}" for e in INVARIANTS[target](obj["data"])]
        for e in errors:
            report.fail(f"{path}:{n}", f"[{target}] {e}")
        if isinstance(obj, dict) and isinstance(obj.get("id"), int):
            # The four state events a new connection starts with carry the run's latest id.
            repeats_ok = obj["id"] == last_id and obj.get("event") in CONNECT_STATE_EVENTS
            if obj["id"] < last_id or (obj["id"] == last_id and not repeats_ok):
                report.fail(f"{path}:{n}", "event ids must increase (connect-time state events may repeat one)")
            last_id = obj["id"]
            if "at_ms" not in obj:
                report.fail(f"{path}:{n}", "recorded events need at_ms")
    return header


def envelope_payload_schemas(schema_rel: str, registry: Registry) -> dict[str, str]:
    """Map event name -> payload schema for an envelope whose oneOf branches pin `event`."""
    schema = registry.contents(ID_BASE + schema_rel)
    base = schema_rel.rsplit("/", 1)[0] + "/" if "/" in schema_rel else ""
    out = {}
    for branch in schema.get("oneOf", []):
        props = branch.get("properties", {})
        name = props.get("event", {}).get("const")
        ref = props.get("data", {}).get("$ref")
        if isinstance(name, str) and isinstance(ref, str) and "#" not in ref:
            out[name] = Path(base + ref).as_posix()
    return out


def check_examples(path: str, doc: Any, registry: Registry, report: Report) -> None:
    check_document(path, doc, "fixture-collection.schema.json", registry, report)
    if not isinstance(doc, dict) or "schema" not in doc or "examples" not in doc:
        return
    target = doc["schema"]
    if not (SCHEMAS / target).is_file():
        report.fail(path, f"schema {target} does not exist")
        return
    for i, example in enumerate(doc["examples"]):
        check_document(f"{path} examples[{i}]", example, target, registry, report)


def production_problems(header: Any) -> list[str]:
    if not isinstance(header, dict):
        return []
    problems = []
    if header.get("fixture") is True:
        problems.append("fixture: true is not allowed in production data")
    if str(header.get("commit", "")).endswith("-dirty"):
        problems.append("generated from uncommitted code (-dirty commit)")
    return problems


def run(paths: list[str] | None, production: bool) -> Report:
    registry, _ = load_registry()
    roots, production_roots, rules = load_rules()
    files = paths if paths else candidate_files(roots)
    report = Report()
    for path in files:
        rel = Path(path).resolve().relative_to(REPO_ROOT).as_posix() if Path(path).is_absolute() else path
        rule = match_rule(rel, rules)
        if rule is None:
            report.fail(rel, "no rule in contracts/schema-map.json matches this file")
            continue
        text = (REPO_ROOT / rel).read_text(encoding="utf-8")
        report.checked += 1
        if rel.endswith(".ndjson"):
            if rule.lines is None:
                report.fail(rel, "NDJSON file matched a rule without a lines schema")
                continue
            header = check_ndjson(rel, text, rule, registry, report)
        else:
            try:
                doc = json.loads(text)
            except json.JSONDecodeError as exc:
                report.fail(rel, f"invalid JSON ({exc.msg} at line {exc.lineno})")
                continue
            if rule.examples:
                check_examples(rel, doc, registry, report)
            else:
                check_document(rel, doc, rule.schema, registry, report)
            header = doc
        if production and any(rel == r or rel.startswith(r + "/") for r in production_roots):
            for problem in production_problems(header):
                report.fail(rel, problem)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("paths", nargs="*", help="files to check (default: every file the map covers)")
    parser.add_argument(
        "--production",
        action="store_true",
        help="also fail on fixture: true or a -dirty commit in production data folders",
    )
    args = parser.parse_args(argv)
    report = run(args.paths or None, args.production)
    assert report.errors is not None
    for line in report.errors:
        print(f"FAIL {line}")
    mode = " (production)" if args.production else ""
    print(f"checked {report.checked} file(s){mode}: {len(report.errors)} problem(s)")
    return 1 if report.errors else 0


if __name__ == "__main__":
    sys.exit(main())
