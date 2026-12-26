"""A model of a desk's own: trained and calibrated on the messages it labelled, and on nothing else.

    uv run siaga-eval desk labels.csv --out ../desk-data

A server whose SIAGA_DATA_DIR is that folder sorts messages with it. Nothing of HumAID, whose
licence is non-commercial, is in the two files this writes.
"""

from __future__ import annotations

import csv
import random
import re
from collections.abc import Sequence
from dataclasses import replace
from pathlib import Path

import numpy as np

from . import calibrate, evaluate, paths
from .embed import MODEL as EMBED_MODEL
from .embed import Embedder, runtime
from .humaid import CLASSES, Message
from .privacy import mask_phones
from .provenance import Provenance, write_json

SOURCE = "own_messages"
SEED = 20261227
MESSAGE_COLUMNS = ("message", "text")
CLASS_COLUMNS = ("type", "class")
# How the console names the classes in the file it gives back (frontend/src/shared/lib/labels.ts).
LABELS = {
    "Request for help": "requests_or_urgent_needs",
    "Casualties": "injured_or_dead_people",
    "Missing people": "missing_or_found_people",
    "Caution and advice": "caution_and_advice",
    "Displaced people": "displaced_people_and_evacuations",
    "Infrastructure damage": "infrastructure_and_utility_damage",
    "Rescue and donations": "rescue_volunteering_or_donation_effort",
    "Other relevant": "other_relevant_information",
    "Sympathy and support": "sympathy_and_support",
    "Not humanitarian": "not_humanitarian",
}


def read(path: Path) -> tuple[list[Message], int]:
    """The labelled messages of a CSV file, phone numbers masked as the server masks them, and how
    many rows it left out: copies of a message, and rows without a message or a class."""
    with path.open(encoding="utf-8-sig", newline="") as file:
        separator = max(",;\t", key=file.readline().count)
        file.seek(0)
        rows = csv.DictReader(file, delimiter=separator)
        names = {(name or "").strip().lower(): name for name in rows.fieldnames or []}

        def column(accepted: Sequence[str]) -> str:
            for name in accepted:
                if name in names:
                    return names[name]
            raise SystemExit(f"{path}: the first line has to name a column named {' or '.join(accepted)}.")

        text_column, class_column = column(MESSAGE_COLUMNS), column(CLASS_COLUMNS)
        messages: dict[str, Message] = {}
        n_rows = 0
        for row in rows:
            n_rows += 1
            text = " ".join((row[text_column] or "").split())
            # The console puts a ' before a text that a spreadsheet would run as a formula.
            text = mask_phones(re.sub(r"^'(?=[=+@-])", "", text))
            name = (row[class_column] or "").strip()
            if not text or not name:
                continue
            label = LABELS.get(name, name)
            if label not in CLASSES:
                known = ", ".join(LABELS)
                raise SystemExit(f'{path}, line {rows.line_num}: "{name}" is no class. The classes are: {known}.')
            messages.setdefault(text, Message(str(n_rows), text, label, "", SOURCE))
    return list(messages.values()), n_rows - len(messages)


def halves(messages: Sequence[Message], seed: int = SEED) -> list[Message]:
    """Half of every class to train on and the other half to set the thresholds, drawn at random."""
    drawn = random.Random(seed).sample(range(len(messages)), len(messages))
    drawn.sort(key=lambda i: messages[i].label)
    train = set(drawn[::2])
    return [replace(m, split="train" if i in train else "dev") for i, m in enumerate(messages)]


def fit(messages: list[Message], embeddings: np.ndarray) -> evaluate.Fitted:
    corpus = evaluate.Corpus({SOURCE: messages}, {SOURCE: embeddings}, EMBED_MODEL, runtime())
    return evaluate.fit(corpus, [SOURCE], "final", None)


def run(labels: Path, out: Path) -> None:
    messages, left_out = read(labels)
    messages = halves(messages)
    n = {"s0": sum(m.is_p0 for m in messages), "s1": sum(m.is_request for m in messages)}
    # One half sets the thresholds, so a limit takes twice the messages its certificate does.
    needs = {alpha: 2 * calibrate.min_n_zero_misses(alpha, calibrate.DELTA / 2) for alpha in calibrate.ALPHAS}
    print(
        f"{len(messages)} messages, {n['s0']} of them urgent and {n['s1']} a request for help; "
        f"{left_out} rows left out (copies, or without a message or a type)."
    )
    if n["s0"] < min(needs.values()):
        limits = ", ".join(f"{alpha:.0%} takes {need}" for alpha, need in needs.items())
        raise SystemExit(f"{n['s0']} urgent messages are too few to promise a limit: {limits}. Nothing was written.")

    fitted = fit(messages, Embedder().embed([m.text for m in messages]))
    provenance = Provenance.capture(repo=paths.REPO_ROOT)
    write_json(out / "models" / "final.json", fitted.model_doc, provenance)
    write_json(out / "calibration" / "final.json", fitted.calibration, provenance)

    print("\nlimit  urgent messages       requests for help     people read")
    s0, s1 = (np.array(fitted.calibration_scores[score]) for score in ("s0", "s1"))
    for alpha, need in needs.items():
        taus = calibrate.thresholds(fitted.calibration, alpha)
        held = ["certified" if tau else f"needs {need}, has {n[s]}" for s, tau in zip(n, taus, strict=True)]
        share = np.mean(calibrate.gate(s0, s1, *taus) >= 1)
        print(f"{alpha:>5.0%}  {held[0]:20}  {held[1]:20}  {share:.0%}")
    print(f"\nStart the server with SIAGA_DATA_DIR={out.resolve()}")
