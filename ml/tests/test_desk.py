"""A model trained and calibrated on the messages a desk labelled itself."""

from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np
import pytest

from siaga_ml import cli, desk
from siaga_ml.humaid import CLASSES

REQUEST, HURT, OTHER = "requests_or_urgent_needs", "injured_or_dead_people", "other_relevant_information"


class ToyEmbedder:
    """Each class's word points in a direction of its own, with a little noise from the text."""

    def embed(self, texts: list[str]) -> np.ndarray:
        rows = []
        for text in texts:
            seed = sum(ord(c) * (i + 1) for i, c in enumerate(text))
            v = np.random.default_rng(seed).normal(scale=0.4, size=8)
            v[[REQUEST, HURT, OTHER].index(next(c for c in (REQUEST, HURT, OTHER) if c in text))] += 1
            rows.append(v / np.linalg.norm(v))
        return np.array(rows, dtype=np.float32)


@pytest.fixture
def toy_embedder(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(desk, "Embedder", ToyEmbedder)


def write_csv(path: Path, counts: dict[str, int]) -> Path:
    rows = [f"{c} number {i},{c}" for c, n in counts.items() for i in range(n)]
    path.write_text("\n".join(["message,type", *rows]) + "\n", encoding="utf-8")
    return path


def test_reads_the_file_a_spreadsheet_or_the_console_wrote(tmp_path: Path) -> None:
    path = tmp_path / "labels.csv"
    path.write_text(
        "\ufefforder;status;type;message\r\n"
        '1;Urgent;Request for help;"Boat needed; 4 people, call 0812 3456 7890"\r\n'
        "2;To check;Casualties;Two men hurt\r\n"
        ";Below the line;other_relevant_information;'@grid Power is back\r\n"
        "3;To check;Casualties;Two men  hurt\r\n"
        ";;;\r\n",
        encoding="utf-8",
    )
    messages, left_out = desk.read(path)
    assert [(m.text, m.label) for m in messages] == [
        ("Boat needed; 4 people, call [phone]", REQUEST),
        ("Two men hurt", HURT),
        # The console puts the ' there, or a spreadsheet would run the text as a formula.
        ("@grid Power is back", OTHER),
    ]
    assert left_out == 2


@pytest.mark.parametrize(
    ("content", "problem"),
    [
        ("message,type\nHello,Greeting\n", r'line 2: "Greeting" is no class'),
        ("message,score\nHello,1\n", "a column named type or class"),
        ("note,type\nHello,Casualties\n", "a column named message or text"),
    ],
)
def test_says_what_is_wrong_with_a_file(tmp_path: Path, content: str, problem: str) -> None:
    path = tmp_path / "labels.csv"
    path.write_text(content, encoding="utf-8")
    with pytest.raises(SystemExit, match=problem):
        desk.read(path)


def test_knows_the_class_names_the_console_writes(repo_root: Path) -> None:
    source = (repo_root / "frontend/src/shared/lib/labels.ts").read_text(encoding="utf-8")
    table = source.split("CLASS_LABEL", 1)[1].split("{", 1)[1].split("}", 1)[0]
    assert {label: name for name, label in re.findall(r"(\w+): '([^']+)'", table)} == desk.LABELS
    assert sorted(desk.LABELS.values()) == sorted(CLASSES)


def test_a_model_of_a_desks_own_knows_nothing_but_its_labels(
    tmp_path: Path, validator, toy_embedder: None, capsys: pytest.CaptureFixture[str]
) -> None:
    labels = write_csv(tmp_path / "labels.csv", {REQUEST: 60, HURT: 100, OTHER: 300})
    assert cli.main(["desk", str(labels), "--out", str(tmp_path / "desk")]) == 0

    model = json.loads((tmp_path / "desk/models/final.json").read_text(encoding="utf-8"))
    calibration = json.loads((tmp_path / "desk/calibration/final.json").read_text(encoding="utf-8"))
    provenance = ("commit", "generated_at", "fixture")
    validator("data/models/final.json", {k: v for k, v in model.items() if k not in provenance})
    validator("data/calibration/final.json", {k: v for k, v in calibration.items() if k not in provenance})
    assert model["trained_on"] == calibration["calibrated_on"] == ["own_messages"]
    # One half trains, the other sets the line: 80 of the 160 urgent ones, 30 of the 60 requests.
    assert model["hyperparameters"]["n_train"] == calibration["n_calibration"] == 230
    entries = {(e["score"], e["alpha"]): e for e in calibration["entries"]}
    assert (entries["s0", 0.05]["n"], entries["s1", 0.05]["n"]) == (80, 30)
    assert [a for a in (0.02, 0.05, 0.1) if entries["s0", a]["certifiable"]] == [0.05, 0.1]
    assert not any(entries["s1", a]["certifiable"] for a in (0.02, 0.05, 0.1))
    out = capsys.readouterr().out
    assert "460 messages, 160 of them urgent and 60 a request for help" in out
    # 183 in the half that sets the line are 366 in the file.
    assert re.search(r"2% +needs 366, has 160 +needs 366, has 60 +100%", out)
    assert re.search(r"5% +certified +needs 144, has 60 +\d+%", out)


def test_refuses_a_file_that_certifies_no_limit(tmp_path: Path, toy_embedder: None) -> None:
    labels = write_csv(tmp_path / "labels.csv", {REQUEST: 40, OTHER: 400})
    with pytest.raises(SystemExit, match=r"^40 urgent messages.*10% takes 72"):
        cli.main(["desk", str(labels), "--out", str(tmp_path / "desk")])
    assert not (tmp_path / "desk").exists()
