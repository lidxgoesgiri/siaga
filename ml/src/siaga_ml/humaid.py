"""HumAID events (QCRI/HumAID-events on Hugging Face, CC BY-NC-SA 4.0): download and loading.

Each event folder holds train.json, dev.json and test.json, lists of
{"tweet_id", "tweet_text", "class_label"}. Raw files stay in data/raw/humaid/ and never enter git.
"""

from __future__ import annotations

import json
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from .paths import HUMAID_DIR
from .privacy import mask_phones

DATASET = "QCRI/HumAID-events"
# The revision eval/PREREGISTRATION.md names: every result is computed on it, not on the latest.
REVISION = "2e7ea23332006f075068b90d401b178d847b447a"
HF_API = f"https://huggingface.co/api/datasets/{DATASET}/revision/{REVISION}"
SPLITS = ("train", "dev", "test")

CLASSES = (
    "caution_and_advice",
    "displaced_people_and_evacuations",
    "infrastructure_and_utility_damage",
    "injured_or_dead_people",
    "missing_or_found_people",
    "not_humanitarian",
    "other_relevant_information",
    "requests_or_urgent_needs",
    "rescue_volunteering_or_donation_effort",
    "sympathy_and_support",
)
P0_CLASSES = ("requests_or_urgent_needs", "injured_or_dead_people", "missing_or_found_people")
REQUESTS_CLASS = "requests_or_urgent_needs"

TWITTER_EPOCH_MS = 1288834974657


@dataclass(frozen=True)
class Message:
    id: str
    text: str
    label: str
    split: str
    event: str

    @property
    def is_p0(self) -> bool:
        return self.label in P0_CLASSES

    @property
    def is_request(self) -> bool:
        return self.label == REQUESTS_CLASS

    @property
    def ms(self) -> int:
        return snowflake_ms(self.id)


def snowflake_ms(tweet_id: str | int) -> int:
    """Unix milliseconds encoded in a tweet id (ids minted after November 2010)."""
    return (int(tweet_id) >> 22) + TWITTER_EPOCH_MS


def iso_ms(ms: int) -> str:
    """RFC 3339 UTC timestamp with millisecond precision."""
    moment = datetime.fromtimestamp(ms / 1000, UTC)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ms % 1000:03d}Z"


def download(dest: Path = HUMAID_DIR) -> str:
    """Downloads every event split of the pinned revision; returns that revision (commit sha)."""
    with urllib.request.urlopen(HF_API, timeout=60) as resp:
        info = json.load(resp)
    sha = info["sha"]
    if sha != REVISION:
        raise RuntimeError(f"{DATASET}: asked for revision {REVISION}, got {sha}")
    files = [s["rfilename"] for s in info["siblings"] if s["rfilename"].endswith(".json")]
    for rel in files:
        target = dest / rel
        if target.exists():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        url = f"https://huggingface.co/datasets/{DATASET}/resolve/{sha}/{rel}"
        with urllib.request.urlopen(url, timeout=120) as resp:
            target.write_bytes(resp.read())
    (dest / "REVISION").write_text(sha + "\n", encoding="utf-8")
    return sha


def revision(root: Path = HUMAID_DIR) -> str | None:
    path = root / "REVISION"
    return path.read_text(encoding="utf-8").strip() if path.exists() else None


def list_events(root: Path = HUMAID_DIR) -> list[str]:
    return sorted(p.name for p in root.iterdir() if p.is_dir() and (p / "train.json").exists())


def load_event(event: str, root: Path = HUMAID_DIR) -> list[Message]:
    """All labeled messages of one event, train then dev then test, in file order."""
    out: list[Message] = []
    for split in SPLITS:
        rows = json.loads((root / event / f"{split}.json").read_text(encoding="utf-8"))
        for row in rows:
            label = row["class_label"]
            if label not in CLASSES:
                raise ValueError(f"{event}/{split}: unknown class {label!r}")
            # Phone numbers are masked at load, so training, evaluation and every committed file see
            # the same text the server will embed.
            out.append(Message(str(row["tweet_id"]), mask_phones(row["tweet_text"]), label, split, event))
    return out


def load_all(root: Path = HUMAID_DIR) -> dict[str, list[Message]]:
    return {event: load_event(event, root) for event in list_events(root)}


def list_events_safe(root: Path = HUMAID_DIR) -> list[str]:
    return list_events(root) if root.exists() else []
