"""Every committed data file validates against its contract, using the repo's own validator."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from types import ModuleType


def load_validator(repo_root: Path) -> ModuleType:
    path = repo_root / "contracts/tools/validate.py"
    spec = importlib.util.spec_from_file_location("siaga_contract_validate", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    # Dataclasses in the validator look their module up in sys.modules.
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def test_data_files_match_the_contracts(repo_root: Path) -> None:
    report = load_validator(repo_root).run(None, production=False)
    assert report.checked > 0
    assert not report.errors, "\n".join(report.errors)


def test_cli_stub_says_not_implemented() -> None:
    from siaga_ml.cli import NOT_IMPLEMENTED, main

    assert main([]) == NOT_IMPLEMENTED
