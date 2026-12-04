"""Tests for the load-test helpers: bodies are unique and results satisfy the contract.

Run from the repo root:
  uv run --with pytest --with 'jsonschema[format-nongpl]>=4.23' --with 'referencing>=0.35' \
      pytest loadtest/tests
"""

from __future__ import annotations

import importlib.util
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parents[2]


def load(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


bodies = load("lt_bodies", ROOT / "loadtest/bodies.py")
summarize = load("lt_summarize", ROOT / "loadtest/summarize.py")
validate = load("lt_validate", ROOT / "contracts/tools/validate.py")

SCHEMA = "data/loadtest.schema.json"

OHA = {
    "summary": {"total": 60.2, "successRate": 0.99},
    "latencyPercentiles": {"p50": 0.004, "p95": 0.0105, "p99": 0.02},
    "statusCodeDistribution": {"202": 29_800, "429": 150},
    "errorDistribution": {"connection closed": 50},
}


def errors(doc: dict) -> list[str]:
    registry, _ = validate.load_registry()
    found = validate.schema_errors(doc, validate.validator_for(SCHEMA, registry))
    return found + validate.inv_loadtest(doc)


def result(**overrides: object) -> dict:
    kwargs = dict(
        scenario="spike_10x",
        description="Spike test",
        target="local",
        llm="on",
        requested_rps=500.0,
        duration_s=60.0,
        decisions_stored=29_790,
        queue_depth_max=1200,
        drain_s=12.5,
        machine=summarize.local_machine(None),
        tool_version="1.17.0",
        commit="0123456789abcdef0123456789abcdef01234567",
        now=datetime(2026, 12, 5, 3, 0, tzinfo=UTC),
    )
    kwargs.update(overrides)
    return summarize.summarize(OHA, **kwargs)


def test_bodies_are_unique_valid_messages(tmp_path: Path) -> None:
    out = tmp_path / "b.ndjson"
    bodies.write_bodies("01a2456e-824e-7000-8000-000000000001", 500, out)
    lines = out.read_text().splitlines()
    assert len(lines) == 500 == len(set(lines))
    registry, _ = validate.load_registry()
    v = validate.validator_for("api/ingest-request.schema.json", registry)
    for line in lines[:20]:
        assert validate.schema_errors(json.loads(line), v) == []


def test_counts_and_percentiles() -> None:
    doc = result()
    assert doc["n_requests"] == 30_000
    assert doc["n_errors"] == 200
    assert doc["messages_sent"] == 29_800
    assert doc["lost"] == 10
    assert doc["p95_ms"] == 10.5
    assert doc["rps"] == round(29_800 / 60.2, 2)
    assert doc["fixture"] is False
    assert errors(doc) == []


def test_stored_messages_replace_accepted_requests_when_counted() -> None:
    # oha -Z repeats lines, and the server keeps one copy of each: the stored count is what was sent.
    doc = result(messages_stored=29_790)
    assert doc["messages_sent"] == 29_790
    assert doc["lost"] == 0
    assert errors(doc) == []


def test_unmeasured_fields_are_null() -> None:
    doc = result(decisions_stored=None, queue_depth_max=None, drain_s=None, requested_rps=None)
    assert doc["lost"] is None
    assert errors(doc) == []


def test_machine_is_measured() -> None:
    machine = summarize.local_machine("Example plan")
    assert machine["vcpus"] > 0 and machine["ram_gb"] > 0
    assert machine["provider"] == "Example plan"
