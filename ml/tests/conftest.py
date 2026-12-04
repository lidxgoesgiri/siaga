from __future__ import annotations

from pathlib import Path

import pytest


@pytest.fixture(scope="session")
def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


@pytest.fixture(scope="session")
def validator(repo_root: Path):
    """validate(rel_path, payload): checks a payload against the schema and invariants for that path."""
    import importlib.util
    import sys

    from siaga_ml.provenance import Provenance

    spec = importlib.util.spec_from_file_location("siaga_contract_validate", repo_root / "contracts/tools/validate.py")
    assert spec is not None and spec.loader is not None
    v = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = v
    spec.loader.exec_module(v)
    registry, _ = v.load_registry()
    _, _, rules = v.load_rules()

    def check(rel: str, payload: dict) -> None:
        doc = Provenance(commit="0123abc", generated_at="2026-12-04T00:00:00Z").fields() | payload
        rule = v.match_rule(rel, rules)
        assert rule is not None
        errors = v.schema_errors(doc, v.validator_for(rule.schema, registry))
        assert not errors, errors
        invariant = v.INVARIANTS.get(rule.schema)
        if invariant:
            problems = invariant(doc)
            assert not problems, problems

    return check
