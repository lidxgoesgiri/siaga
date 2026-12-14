from __future__ import annotations

import io
import json
from pathlib import Path

import pytest

from siaga_ml import events, humaid
from siaga_ml.baselines import keyword_match
from siaga_ml.humaid import Message, iso_ms, snowflake_ms
from siaga_ml.stats import event_stats


def tweet_id(ms: int, seq: int = 0) -> str:
    return str(((ms - humaid.TWITTER_EPOCH_MS) << 22) | seq)


def make_event(root: Path, event: str, rows: dict[str, list[tuple[int, str, str]]]) -> None:
    (root / event).mkdir(parents=True)
    for split in humaid.SPLITS:
        data = [{"tweet_id": int(tweet_id(ms, i)), "tweet_text": text, "class_label": label}
                for i, (ms, text, label) in enumerate(rows.get(split, []))]  # fmt: skip
        (root / event / f"{split}.json").write_text(json.dumps(data))


BASE = 1503900000000  # 2017-08-28T06:00:00Z


def test_snowflake_round_trip() -> None:
    assert snowflake_ms(tweet_id(BASE, 7)) == BASE
    assert iso_ms(BASE + 5) == "2017-08-28T06:00:00.005Z"


def test_load_masks_phones_and_keeps_splits(tmp_path: Path) -> None:
    make_event(
        tmp_path,
        "hurricane_harvey_2017",
        {
            "train": [(BASE, "call 0812 3456 7890 now", "requests_or_urgent_needs")],
            "dev": [(BASE + 1000, "stay safe", "caution_and_advice")],
            "test": [(BASE + 2000, "so sad", "sympathy_and_support")],
        },
    )
    msgs = humaid.load_event("hurricane_harvey_2017", tmp_path)
    assert [m.split for m in msgs] == ["train", "dev", "test"]
    assert msgs[0].text == "call [phone] now" and msgs[0].is_p0 and msgs[0].is_request
    assert humaid.list_events(tmp_path) == ["hurricane_harvey_2017"]


def test_download_fetches_the_preregistered_revision(
    tmp_path: Path, repo_root: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert humaid.REVISION in (repo_root / "eval/PREREGISTRATION.md").read_text(encoding="utf-8")
    listing = {"sha": humaid.REVISION, "siblings": [{"rfilename": "x_2017/train.json"}, {"rfilename": "README.md"}]}
    urls: list[str] = []

    def urlopen(url: str, timeout: float) -> io.BytesIO:
        urls.append(url)
        return io.BytesIO(json.dumps(listing if "/api/" in url else []).encode())

    monkeypatch.setattr(humaid.urllib.request, "urlopen", urlopen)
    assert humaid.download(tmp_path) == humaid.REVISION
    assert urls == [
        f"https://huggingface.co/api/datasets/{humaid.DATASET}/revision/{humaid.REVISION}",
        f"https://huggingface.co/datasets/{humaid.DATASET}/resolve/{humaid.REVISION}/x_2017/train.json",
    ]
    assert humaid.revision(tmp_path) == humaid.REVISION

    listing["sha"] = "0" * 40
    with pytest.raises(RuntimeError, match="asked for revision"):
        humaid.download(tmp_path / "other")


def test_unknown_label_is_refused(tmp_path: Path) -> None:
    make_event(tmp_path, "x_2017", {"train": [(BASE, "a", "weather")]})
    with pytest.raises(ValueError, match="unknown class"):
        humaid.load_event("x_2017", tmp_path)


def test_event_stats_validate(validator) -> None:
    hour = 3_600_000
    msgs = [
        Message(tweet_id(BASE + 1234), "a", "requests_or_urgent_needs", "train", "hurricane_harvey_2017"),
        Message(tweet_id(BASE + 10, 1), "b", "not_humanitarian", "dev", "hurricane_harvey_2017"),
        Message(tweet_id(BASE + 3 * hour + 5), "c", "injured_or_dead_people", "test", "hurricane_harvey_2017"),
    ]
    doc = event_stats("hurricane_harvey_2017", msgs)
    assert doc["per_hour"] == [2, 0, 0, 1]
    assert doc["per_hour_p0"] == [1, 0, 0, 1]
    assert doc["p0_t"] == [1.224, 3 * 3600 - 0.005]
    assert doc["start_at"] == "2017-08-28T06:00:00.010Z"
    assert doc["hour_labels"][0] == "2017-08-28T06:00:00Z"
    validator("data/stats/hurricane_harvey_2017.json", doc)


def test_catalog_validates_and_has_one_lockbox(validator) -> None:
    ids = sorted(events.CATALOG)
    doc = events.catalog_payload(ids, events.draw_lockbox(ids))
    validator("data/events.json", doc)
    assert sum(e["lockbox"] for e in doc["events"]) == 1


def test_lockbox_draw_is_the_preregistered_one() -> None:
    assert events.draw_lockbox(sorted(events.CATALOG)) == "midwestern_us_floods_2019"
    assert events.draw_lockbox(list(reversed(sorted(events.CATALOG)))) == "midwestern_us_floods_2019"


@pytest.mark.parametrize(
    ("text", "hit"),
    [
        ("We NEED help on Elm St", True),
        ("#HarveyRescue boats out", False),
        ("911 lines are down", True),
        ("helpful tips for drivers", False),
        ("3 people dead, 2 missing", True),
    ],
)
def test_keyword_tokens(text: str, hit: bool) -> None:
    assert keyword_match(text) is hit
