"""Take one draft of the incident agent out of the run recording, for the landing page.

Usage, from the repo root, after scripts/record_run.py:

    python3 scripts/draft_sample.py --place Kochi

Writes the draft as it ended, the reports it read and counts over every draft of that run to
data/agent/draft-sample.json: among them how many posts the model cited in all, how many of those the
dataset labels urgent, and the same two for the posts that the classifier had scored low. It adds the
steps of another draft that the check sent back and that passed after a correction, if the run has
one. A test compares the file with the recording. Standard library only.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RECORDING = "frontend/public/data/recorded-run.ndjson"
OUT = "data/agent/draft-sample.json"
# The same number as LIKELY_URGENT in backend/crates/core/src/gate.rs.
LIKELY_URGENT = 0.5


def read(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def sample(lines: list[dict], place: str) -> dict:
    header, events = lines[0], lines[1:]
    messages = {e["data"]["id"]: e["data"] for e in events if e["event"] == "message.decided"}
    # The last state of each draft.
    drafts = {e["data"]["id"]: e["data"] for e in events if e["event"] == "draft.updated"}
    finished = [d for d in drafts.values() if d["status"] != "working"]
    drafted = [d for d in finished if d["status"] != "nothing"]
    by_model = [d for d in drafted if d["author"] == "agent"]
    draft = next((d for d in by_model if d["place"] == place), None)
    if draft is None:
        sys.exit(f"the model drafted nothing for {place}; it did for {sorted({d['place'] for d in by_model})}")
    returned = (d for d in by_model if d is not draft and any(s["kind"] == "sent_back" for s in d["steps"]))
    catalog = json.loads((ROOT / "data/events.json").read_text(encoding="utf-8"))["events"]
    # The dataset's own labels, by the time of the post: no two posts of an event share one.
    corpus = json.loads((ROOT / f"data/replay/{header['event']}.json").read_text(encoding="utf-8"))["messages"]
    urgent_at = {m["t"]: m["is_p0"] for m in corpus}
    cited = {r["message_id"] for d in by_model for r in d["reports"] if r["quote"]}
    low = {id for id in cited if messages[id]["s0"] < LIKELY_URGENT}
    return {
        "commit": header["commit"],
        "generated_at": header["generated_at"],
        "fixture": header["fixture"],
        "event": header["event"],
        "event_name": next(e["name"] for e in catalog if e["id"] == header["event"]),
        "alpha": header["alpha"],
        "run": {
            "messages": len(messages),
            "finished": len(finished),
            "by_model": len(by_model),
            "by_rules": len(drafted) - len(by_model),
            "nothing": len(finished) - len(drafted),
            "sent_back": sum(any(s["kind"] == "sent_back" for s in d["steps"]) for d in finished),
            "cited": len(cited),
            "cited_urgent": sum(urgent_at[messages[id]["t"]] for id in cited),
            "cited_low": len(low),
            "cited_low_urgent": sum(urgent_at[messages[id]["t"]] for id in low),
        },
        "draft": draft,
        "returned": next((d["steps"] for d in returned), None),
        "reports": [
            {key: messages[r["message_id"]][key] for key in ("id", "text", "t", "s0")} for r in draft["reports"]
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--place", required=True)
    parser.add_argument("--recording", type=Path, default=ROOT / RECORDING)
    parser.add_argument("--out", type=Path, default=ROOT / OUT)
    args = parser.parse_args()
    result = sample(read(args.recording), args.place)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{args.out}: {result['draft']['place']}, {result['run']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
