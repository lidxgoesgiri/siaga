"""README tables, generated from the committed result files (never typed by hand).

Writes eval/results/README_TABLES.md and eval/results/AGENT_LOG.md and fills the marked blocks of
README.md:

    <!-- tables:begin NAME -->  ...  <!-- tables:end NAME -->

with NAME one of `headline`, `case`, `desk`, `eval` (one table; README_TABLES.md has them all) and `load`.
Every number is read from eval/results/*.json, loadtest/results/*.json or, for the case, from
data/agent/draft-sample.json, and the commit of each source file is printed under its table.
`check()` (`siaga-eval tables --check`) fails when one of the three differs from what the result
files produce.
"""

from __future__ import annotations

import html
import json
import re
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any

from . import paths
from .queue_order import LIKELY_URGENT

OUT = paths.RESULTS_DIR / "README_TABLES.md"
README = paths.REPO_ROOT / "README.md"
LOADTEST_DIR = paths.REPO_ROOT / "loadtest" / "results"
CASE = paths.REPO_ROOT / "data" / "agent" / "draft-sample.json"
RECORDING = paths.REPO_ROOT / "frontend" / "public" / "data" / "recorded-run.ndjson"
LOG = paths.RESULTS_DIR / "AGENT_LOG.md"
HEADLINE_ALPHA = 0.05
LOAD_SCENARIOS = ("steady", "spike_10x", "spike_10x_llm_off")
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
        # Same order and names as the "not run" rows above, so each reason reads with its method.
        not_run = [(k, b) for k, b in status["baselines"].items() if b["status"] != "run"]
        lines += [""] + [f"{b['id']} ({k}): not run. {b['reason']}" for k, b in not_run]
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


def short_queues(doc: dict[str, Any]) -> str:
    """The events whose queue holds fewer than 90% of their urgent messages, or ""."""
    return ", ".join(f"`{r['event']}`" for r in doc["per_event"] if r["read_for_90"] is None)


def first_cards_line(doc: dict[str, Any]) -> str:
    """One sentence on the order of the queue, for the README's first numbers."""
    s = doc["summary"]
    urgent, request = (
        [pct(s[key][name]["20"]["mean"]) for name in ("requests_first", "oldest_first")]
        for key in ("first", "first_requests")
    )
    short = short_queues(doc)
    but = f"; the queue of {short} holds fewer than 90% of them" if short else ""
    return (
        f"On the same held-out events {request[0]} of the first 20 cards are requests for help and {urgent[0]} are "
        f"urgent, against {request[1]} and {urgent[1]} when the queue runs oldest first. Working from the top, a "
        f"dispatcher has met 90% of the urgent messages after reading {pct(s['read_for_90']['median'])} of all "
        f"messages, against {pct(s['arrival_for_90']['median'])} in order of arrival (median event{but})."
    )


def queue_order_table(doc: dict[str, Any]) -> list[str]:
    """What a dispatcher meets first, and what the "Urgent" label and the words of distress do."""
    s = doc["summary"]

    def cells(name: str, n: str) -> str:
        v = s["first"][name][n]
        return f"{pct(s['first_requests'][name][n]['mean'])} | {pct(v['mean'])} (lowest event {pct(v['lowest'])})"

    reads, label, words = s["read_for_90"], s["label"], s["words"]
    n_urgent = {r["event"]: r["n_urgent"] for r in doc["per_event"]}
    worst, worst_100 = (s["first"]["requests_first"][n]["lowest_event"] for n in ("20", "100"))
    short = short_queues(doc)
    return [
        f"### What a dispatcher meets first ({len(doc['events'])} held-out events, {A} = {doc['alpha']:.0%})",
        "",
        "| Order of the queue | Requests for help among the first 20 cards | Urgent among the first 20 "
        "| Requests among the first 100 | Urgent among the first 100 |",
        "|---|---|---|---|---|",
        *(
            f"| {title} | {cells(name, '20')} | {cells(name, '100')} |"
            for name, title in (
                ("requests_first", "Requests for help first, as in the console"),
                ("most_likely_urgent_first", "Most likely urgent first"),
                ("oldest_first", "Oldest first"),
            )
        ),
        "",
        f"The lowest event in the console's order is `{worst}` among the first 20 cards ({n_urgent[worst]} urgent "
        f"messages in all) and `{worst_100}` among the first 100 ({n_urgent[worst_100]}). By the urgency score alone "
        "more of the first cards are urgent, but nearly all of those tell of people hurt, dead or missing, and hardly "
        "one asks for help. The order was chosen on these same events.",
        "",
        f"A dispatcher who works from the top has met 90% of an event's urgent messages after reading "
        f"{pct(reads['median'])} of its messages in the median event, {pct(reads['highest'])} at most; "
        f"the whole queue is {pct(s['queue_share'])}. In order of arrival it takes "
        f"{pct(s['arrival_for_90']['median'])} in the median event, {pct(s['arrival_for_90']['lowest'])} at least. "
        + (
            f"The queue of {short} holds fewer than 90% of its urgent messages, so it is not in that median. "
            if short
            else ""
        )
        + f"The label *Urgent* is right on {pct(label['precision'])} of "
        f"its cards and is on {pct(label['recall'])} of the urgent messages. Words of distress bring "
        f"{words['n_added']:,} more messages into the queue, {words['n_added_urgent']:,} of them labelled urgent: "
        f"{words['n_missed_before']:,} missed urgent messages become {words['n_missed_after']:,}.",
        "",
        "Added after the pre-registered runs, as an amendment to the pre-registration says.",
        "",
        source(doc, "queue_order.json"),
    ]


# The kinds of backend/crates/cli/src/planted.rs.
PLANTED = {
    "number": "A wrong number, one more or a zero more",
    "name": "A name out of another draft",
    "place": "The place of another draft",
    "quote": "A quote with one word left out",
    "source": "A quote credited to another report",
    "team": "Another team",
    "item": "An item that no report names",
}


def agent_check_line(doc: dict[str, Any]) -> str:
    """The README's claim about the check between the agent and the dispatcher."""
    planted, sent_back = (sum(e[key] for e in doc["errors"]) for key in ("planted", "sent_back"))
    item = next(e for e in doc["errors"] if e["error"] == "item")
    return (
        f"We planted {planted:,} errors in the {doc['drafts']} drafts the model wrote in the recorded run, one "
        f"at a time, and the check in plain code sent back {sent_back:,} of them. An item that nobody asked for "
        f"gets past it ({item['sent_back']} of {item['planted']}), which is one reason why a person decides."
    )


TOUR = "https://siaga-three.vercel.app/console?source=recorded"
TEAMS = {"sar": "Search and rescue", "medical": "Medical", "logistics": "Logistics"}
# Who took a step, as the console names them; the writer took all others.
ACTORS = {"sent_back": "Check", "checked": "Check", "objected": "Reviewer", "agreed": "Reviewer", "rules": "Rules"}


def cell(text: str) -> str:
    """Text of a post or a model in a Markdown table: one line, no HTML, no new column."""
    return html.escape(html.unescape(" ".join(text.split())), quote=False).replace("|", "\\|")


def steps_of(draft: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    return [(ACTORS.get(step["kind"], "Writer"), step) for step in draft["steps"]]


def assignment(draft: dict[str, Any]) -> str:
    return f"> **{TEAMS[draft['team']]} to {cell(draft['place'])}.** {cell(draft['summary'])}"


def agent_log(lines: list[dict[str, Any]]) -> str:
    """Every case of the recorded run as it ended: who read, wrote, checked or sent back what, and when."""
    head, start = lines[0], datetime.fromisoformat(lines[0]["generated_at"])
    # The last state of each case, in the order in which they were opened.
    cases = {e["data"]["id"]: e["data"] for e in lines[1:] if e["event"] == "draft.updated"}
    ended = [case for case in cases.values() if case["status"] != "working"]
    by = Counter(case["author"] if case["team"] else "nobody" for case in ended)
    back = sum(any(step["kind"] == "sent_back" for step in case["steps"]) for case in ended)
    waiting = sum(case["status"] == "ready" for case in ended)
    # What the second agent said last of each draft it read.
    verdicts = [said[-1] for case in ended if (said := [s for who, s in steps_of(case) if who == "Reviewer"])]
    agreed = sum(step["kind"] == "agreed" for step in verdicts)
    out = [
        "<!-- Generated by `uv run siaga-eval tables` (ml/src/siaga_ml/tables.py). Do not edit by hand. -->",
        "",
        "# The agents' log of the recorded run",
        "",
        f"The run that the [guided tour]({TOUR}) plays (`frontend/public/data/recorded-run.ndjson`), recorded on the "
        f"hosted demo at commit `{head['commit'][:12]}`{'' if verdicts else ', before there was a second agent'}. "
        "Times count from its start.",
        "",
        f"{len(ended)} cases: {by['agent']} drafted by the model, {by['rules']} by rules, {by['nobody']} with nothing "
        f"to assign. The check sent {back} draft{'' if back == 1 else 's'} back. "
        + (
            f"The second agent read {len(verdicts)} and agreed with {agreed}; the others carry its objection. "
            if verdicts
            else ""
        )
        + f"{waiting} "
        f"{'draft waits' if waiting == 1 else 'drafts wait'} for a person: no team is sent before somebody approves.",
    ]
    for n, case in enumerate(ended, 1):
        out += ["", f"## {n}. {cell(case['place'])}", "", "| At | Who | What happened |", "|---|---|---|"]
        for who, step in steps_of(case):
            at = (datetime.fromisoformat(step["at"]) - start).total_seconds()
            out.append(f"| {at:.1f}\u00a0s | {who} | {cell(step['text'])} |")
        quotes = [
            f"- Report {i}: \u201c{cell(r['quote'])}\u201d" for i, r in enumerate(case["reports"], 1) if r["quote"]
        ]
        if quotes:
            out += ["", "Words the draft relies on:", "", *quotes]
        if case["team"]:
            out += ["", assignment(case)]
    return "\n".join(out) + "\n"


def recording() -> list[dict[str, Any]]:
    return [json.loads(line) for line in RECORDING.read_text(encoding="utf-8").splitlines() if line]


def case_text(doc: dict[str, Any]) -> str:
    """The README's example of the agents: the words a draft rests on, every step, the assignment."""
    draft, scores = doc["draft"], {r["id"]: r["s0"] for r in doc["reports"]}
    # Numbered as in the steps, where the reports that the draft does not cite count too.
    cited = [(n, scores[r["message_id"]], r["quote"]) for n, r in enumerate(draft["reports"], 1) if r["quote"]]
    low = sum(s0 < LIKELY_URGENT for _, s0, _ in cited)
    intro = f"The agent read {len(draft['reports'])} reports and cites {len(cited)} of them."
    if low:
        intro += (
            f" The classifier had scored {low} of the {len(cited)} under {LIKELY_URGENT}, "
            "so the queue did not mark them urgent."
        )
    steps = [(who, step["text"]) for who, step in steps_of(draft)]
    unread = "" if any(who == "Reviewer" for who, _ in steps) else ", before there was a second agent"
    return "\n".join(
        [
            intro,
            "",
            "| Report | Classifier's score | Words the agent quotes |",
            "|---|---|---|",
            *(f"| {n} | {s0:.2f} | {cell(quote)} |" for n, s0, quote in cited),
            "",
            "| Who | What happened |",
            "|---|---|",
            *(f"| {who} | {cell(text)} |" for who, text in steps),
            "| Person | Approves the draft, sends another team or dismisses it. |",
            "",
            assignment(draft),
            "",
            f"_Source: `data/agent/draft-sample.json`, commit `{doc['commit'][:12]}`, recorded "
            f"{doc['generated_at']}{unread}._",
        ]
    )


def agent_check_table(doc: dict[str, Any]) -> list[str]:
    """What the check on the agent's drafts catches, by kind of planted error."""
    team = next(e for e in doc["errors"] if e["error"] == "team")
    return [
        f"### What the check on the agent catches ({doc['drafts']} drafts of the recorded run)",
        "",
        "| Error | Planted | Sent back |",
        "|---|---|---|",
        *(f"| {PLANTED[e['error']]} | {e['planted']} | {e['sent_back']} |" for e in doc["errors"]),
        "",
        f"The check sent back {doc['untouched_sent_back']} of the drafts as the model wrote them. The "
        f"{team['planted'] - team['sent_back']} wrong teams it let through also handle one of the draft's needs. It "
        "looks up quotes, numbers, names and the place in the reports and does not read sense, so an item that "
        "nobody asked for gets past it. `siaga-cli planted-errors` counts this, without a language model.",
        "",
        source(doc, "agent_check.json"),
    ]


def desk_labels_table(doc: dict[str, Any]) -> list[str]:
    """What a model trained on a desk's own labels is worth, by their number."""
    lines = [
        "### A model of a desk's own, by how many messages it has labelled",
        "",
        "| Labelled messages (disasters) | Read to meet 90% of the urgent ones | With the published model "
        f"| In order of arrival | Line at {A} = 10% certified | People read | Missed urgent | Over 10% |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for r in doc["rows"]:
        n, reads, line = f"{r['labels']:,}", r["read_for_90"], r["own_lines"]["0.1"]
        labelled = {
            "first_messages": f"The first {n} messages of the disaster itself",
            "other_disasters": f"{n} messages of other disasters",
        }[r["labelled"]]
        lines.append(
            f"| {labelled} ({r['n_events']}) | {pct(reads['own'])} | {pct(reads['published'])} "
            f"| {pct(reads['arrival'])} | {pct(line['n_certified'] / r['n_trials'], 0)} | {pct(line['read_share'])} "
            f"| {pct(line['missed'])} | {line['n_over']} of {line['n_certified']} |"
        )
    others = next(r for r in doc["rows"] if r["labelled"] == "other_disasters")
    published = others["published_lines"]["0.1"]
    return [
        *lines,
        "",
        f"Each number is the median over the trials, one per held-out disaster and each of {doc['splits']} random "
        "splits of its labels into a half to train on and a half to set the line; the last three columns count only "
        "trials whose labels certify the line. The published model has not seen the disaster; its line at 10% goes "
        f"over in {published['n_over']} of the {published['n_certified']}. With labels of the disaster itself the "
        "model sorts the messages that came after them, and these differ from the first ones, so the line goes over "
        "more often than the promise allows. Exploratory: added after the pre-registered runs and not "
        "pre-registered.",
        "",
        source(doc, "desk_labels.json"),
    ]


def desk_labels_text(doc: dict[str, Any], labels: int = 1000) -> str:
    """The README's paragraph on a model that a desk trains itself."""
    first, others = (
        next(r for r in doc["rows"] if r["labelled"] == source_of and r["labels"] == labels)
        for source_of in ("first_messages", "other_disasters")
    )

    def held(row: dict[str, Any]) -> str:
        line = row["own_lines"]["0.1"]
        return f"{line['n_certified'] - line['n_over']} of {line['n_certified']}"

    reads = others["read_for_90"]
    return "\n".join(
        [
            f"**What {labels:,} labels buy.** A model trained and calibrated on {labels:,} labelled messages of "
            "other disasters, and on nothing else, meets 90% of the urgent messages of a new one after reading "
            f"{pct(reads['own'])} of all messages, against {pct(reads['published'])} with the published model and "
            f"{pct(reads['arrival'])} in order of arrival; its line at {A} = 10% held in {held(others)} trials. With "
            f"the first {labels:,} messages of the disaster itself it takes {pct(first['read_for_90']['own'])}, but "
            f"the line held only in {held(first)}, because later messages differ from the first ones. Exploratory, "
            "not pre-registered.",
            "",
            source(doc, "desk_labels.json"),
        ]
    )


INTRO = (
    "Missed = share of positives the gate sends to the low-priority summary (false negative rate), "
    "with 95% Clopper-Pearson intervals. Read by people = share of all messages sent to the queue. "
    "The guarantee covers in-distribution data only; leave-one-event-out shows what happens on a new "
    "disaster."
)


def cost(doc: dict[str, Any], value: float) -> str:
    """A cost in the unit its provider prices in: dollars, or Adaption's credits."""
    return f"${value:.4f}" if doc["currency"] == "USD" else f"{value:.4f} {doc['currency']}"


def llm_sample_table(b2: dict[str, Any] | None, promotion: dict[str, Any] | None) -> list[str]:
    """B2, the gate alone and the gate with LLM promotion on the same 500-message sample: what each
    misses, what each makes people read, and the model calls and cost per 1,000 messages."""
    lines = [
        "### The LLM on the same 500 messages (B2 and B4 with LLM promotion)",
        "",
        "| Method | Missed P0 (95% CI) | Missed requests (95% CI) | Read by people | Messages sent to the LLM "
        "per 1,000 | Tokens per 1,000 | Cost per 1,000 |",
        "|---|---|---|---|---|---|---|",
    ]
    if b2:
        s = b2["summary"]
        per = s.get("usage", {}).get("per_1000_messages", {})
        tokens = per.get("prompt_tokens", 0) + per.get("completion_tokens", 0)
        lines.append(
            f"| LLM only (B2), `{b2['model']}` | {ci(s['p0'])} | {ci(s['requests'])} | {pct(s['p0']['read_share'])} "
            f"| {per.get('llm_messages', 'n/a')} | {tokens:,} | {cost(b2, per.get('cost', 0))} |"
        )
    if promotion:
        for r in promotion["results"]:
            a = f"{A} = {r['alpha']:.0%}"
            per = r["usage_per_1000_messages"]
            tokens = per["prompt_tokens"] + per["completion_tokens"]
            lines.append(
                f"| Siaga (B4) at {a} | {ci(r['p0']['gate'])} | {ci(r['requests']['gate'])} "
                f"| {pct(r['read_share']['gate'])} | 0 | 0 | 0 |"
            )
            lines.append(
                f"| Siaga with LLM promotion at {a}, `{promotion['model']}` | {ci(r['p0']['gate_and_llm'])} "
                f"| {ci(r['requests']['gate_and_llm'])} | {pct(r['read_share']['gate_and_llm'])} "
                f"| {per['llm_messages']} | {tokens:,} | {cost(promotion, per['cost'])} |"
            )
    names = [name for name, doc in (("llm_only.json", b2), ("siaga_llm.json", promotion)) if doc]
    docs = [doc for doc in (b2, promotion) if doc]
    lines += ["", " ".join(source(doc, name) for doc, name in zip(docs, names, strict=True))]
    return lines


def summary_table(ind: dict[str, Any], loeo: dict[str, Any]) -> list[str]:
    """The README's one table: each method on disasters it knows and on one it has never seen."""
    new = {r["method"] + str(r["alpha"]): r for r in loeo["results"] if r["target"] == "p0"}
    lines = [
        "| Method | Urgent messages missed, disasters it was trained on (95% CI) "
        "| Urgent messages missed, a disaster it has never seen (95% CI) "
        f"| New disasters above {A} | Read by people, new disaster |",
        "|---|---|---|---|---|",
    ]
    for r in ind["results"]:
        if r["target"] == "p0":
            n = new[r["method"] + str(r["alpha"])]
            over = "n/a" if n["violations"] is None else f"{n['violations']} of {n['n_events']}"
            lines.append(f"| {method_name(r)} | {ci(r)} | {ci(n)} | {over} | {pct(n['read_share'])} |")
    return lines


def eval_parts() -> list[list[str]]:
    parts: list[list[str]] = [[INTRO]]
    ind = load("in_distribution.json")
    loeo = load("loeo.json")
    status = load("baselines_status.json")
    if ind:
        parts.append(in_distribution_table(ind))
    if loeo:
        parts.append(loeo_table(loeo, load("loeo_details.json"), status))
        parts.append(per_event_table(loeo, HEADLINE_ALPHA))
    lock = load("lockbox.json")
    if lock:
        parts.append(lockbox_table(lock))
    order = load("queue_order.json")
    if order:
        parts.append(queue_order_table(order))
    agent = load("agent_check.json")
    if agent:
        parts.append(agent_check_table(agent))
    own = load("desk_labels.json")
    if own:
        parts.append(desk_labels_table(own))
    b2, promotion = load("llm_only.json"), load("siaga_llm.json")
    if b2 or promotion:
        parts.append(llm_sample_table(b2, promotion))
    return parts


def join(parts: list[list[str]]) -> str:
    return "\n\n".join("\n".join(p) for p in parts) + "\n"


def render() -> str:
    header = [
        "<!-- Generated by `uv run siaga-eval tables` (ml/src/siaga_ml/tables.py). Do not edit by hand. -->",
        "",
        "## Evaluation results",
    ]
    parts = eval_parts()
    parts[0] = header + [""] + parts[0]
    return join(parts)


def _row(doc: dict[str, Any], method: str, alpha: float | None, target: str) -> dict[str, Any] | None:
    return next(
        (r for r in doc["results"] if r["method"] == method and r["alpha"] == alpha and r["target"] == target),
        None,
    )


def headline() -> str | None:
    """The README's first claim, at HEADLINE_ALPHA, from the in-distribution and LOEO files."""
    ind, loeo = load("in_distribution.json"), load("loeo.json")
    if not ind or not loeo:
        return None
    a = HEADLINE_ALPHA
    i_p0, i_req = _row(ind, "siaga", a, "p0"), _row(ind, "siaga", a, "requests")
    l_p0 = _row(loeo, "siaga", a, "p0")
    if not i_p0 or not i_req or not l_p0:
        return None
    within = l_p0["n_events"] - l_p0["violations"]
    lock = load("lockbox.json")
    order, agent = load("queue_order.json"), load("agent_check.json")
    lock_n = lock["results"][0]["n_messages"] if lock else 0
    total = l_p0["n_messages"] + lock_n
    n_events = l_p0["n_events"] + (1 if lock else 0)
    return "\n".join(
        [
            f"- **The limit.** With {A} = {a:.0%}, at most {a:.0%} of urgent messages skip the dispatcher's "
            "queue, with 95% confidence, as long as new messages resemble the calibration data. On the "
            "held-out test split "
            f"Siaga missed {ci(i_p0)} of urgent messages and {ci(i_req)} of requests for help.",
            f"- **The cost of the limit.** People read {pct(i_p0['read_share'])} of messages instead of all "
            f"of them, {pct(1 - i_p0['read_share'])} fewer.",
            f"- **A disaster it has never seen.** Trained and calibrated without the event, Siaga stayed "
            f"within {a:.0%} on {within} of {l_p0['n_events']} events (pooled miss rate {ci(l_p0)}), "
            f"with people reading {pct(l_p0['read_share'])} of messages.",
            *([f"- **What a dispatcher meets first.** {first_cards_line(order)}"] if order else []),
            *([f"- **What the check on the agent catches.** {agent_check_line(agent)}"] if agent else []),
            f"- **The data.** {total:,} labelled tweets from {n_events} disasters (HumAID): "
            f"{l_p0['n_messages']:,} in the {l_p0['n_events']} leave-one-event-out events and "
            f"{lock_n:,} in the lockbox event.",
            "",
            "_Sources: `eval/results/in_distribution.json`, `eval/results/loeo.json`"
            + (", `eval/results/queue_order.json`" if order else "")
            + (", `eval/results/agent_check.json`" if agent else "")
            + " and `eval/results/lockbox.json`; brackets are 95% Clopper-Pearson intervals._",
        ]
    )


def load_table() -> str | None:
    docs = []
    for name in LOAD_SCENARIOS:
        path = LOADTEST_DIR / f"{name}.json"
        if path.exists():
            docs.append((name, json.loads(path.read_text(encoding="utf-8"))))
    if not docs:
        return None

    def num(v: float | int | None, fmt: str = "{:,}") -> str:
        return "n/a" if v is None else fmt.format(v)

    def rate(d: dict[str, Any]) -> str:
        return f"{d['requested_rps'] if d['requested_rps'] is not None else d['rps']:g}"

    def drain(v: float | None) -> str:
        return "n/a" if v is None else ("under 1 s" if v < 1 else f"{v:.0f} s")

    lines = [
        "| Scenario | Rate, duration | LLM | Requests | Errors | Latency p50 / p95 / p99 "
        "| Distinct messages stored | Decided | Peak queue | Drain |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    machines = set()
    for name, d in docs:
        m = d["machine"]
        machines.add(f"{m['cpu']}, {m['vcpus']:g} vCPUs, {m['ram_gb']:g} GB RAM, {m['os']}")
        lines.append(
            f"| `{name}` | {rate(d)}/s for {d['duration_s']:g} s | {d['llm']} | {d['n_requests']:,} "
            f"| {d['n_errors']} | {d['p50_ms']:.1f} / {d['p95_ms']:.1f} / {d['p99_ms']:.1f} ms "
            f"| {d['messages_sent']:,} | {num(d['decisions_stored'])} | {num(d['queue_depth_max'])} "
            f"| {drain(d['drain_s'])} |"
        )
    targets = {d["target"] for _, d in docs}
    where = "the build machine, not on the hosted instance" if targets == {"local"} else ", ".join(sorted(targets))
    commits = sorted({d["commit"][:12] for _, d in docs})
    lines += [
        "",
        f"Measured on {where}: {'; '.join(sorted(machines))}. Tool: "
        f"{docs[0][1]['tool']['name']} {docs[0][1]['tool']['version']}, against `{docs[0][1]['endpoint']}`.",
        "",
        f"_Source: `loadtest/results/{{{','.join(n for n, _ in docs)}}}.json`, commit "
        f"{', '.join(f'`{c}`' for c in commits)}._",
    ]
    return "\n".join(lines)


def blocks() -> dict[str, str | None]:
    ind, loeo, summary = load("in_distribution.json"), load("loeo.json"), None
    if ind and loeo:
        sources = f"{source(ind, 'in_distribution.json')} {source(loeo, 'loeo.json')}"
        summary = "\n".join([*summary_table(ind, loeo), "", sources])
    own = load("desk_labels.json")
    desk = desk_labels_text(own) if own else None
    case = case_text(json.loads(CASE.read_text(encoding="utf-8")))
    return {"headline": headline(), "case": case, "desk": desk, "eval": summary, "load": load_table()}


BLOCK = re.compile(r"(<!-- tables:begin (\w+) -->\n)(.*?)(<!-- tables:end \2 -->)", re.S)


def fill_readme(text: str) -> str:
    content = blocks()

    def sub(m: re.Match[str]) -> str:
        body = content.get(m.group(2))
        if body is None:
            raise KeyError(f"README block {m.group(2)!r} has no generator or no result files")
        return f"{m.group(1)}{body}\n{m.group(4)}"

    return BLOCK.sub(sub, text)


def write(out: Path = OUT, readme: Path | None = None) -> str:
    text = render()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    if readme is None and out == OUT:
        readme = README
        LOG.write_text(agent_log(recording()), encoding="utf-8")
    if readme is not None and readme.exists():
        old = readme.read_text(encoding="utf-8")
        new = fill_readme(old)
        if new != old:
            readme.write_text(new, encoding="utf-8")
    return text


def check(out: Path = OUT, readme: Path | None = None) -> list[str]:
    """Differences between the committed tables and what the result files produce."""
    problems = []
    if not out.exists() or out.read_text(encoding="utf-8") != render():
        problems.append(f"{out.name} differs from the result files; run `uv run siaga-eval tables`")
    if not LOG.exists() or LOG.read_text(encoding="utf-8") != agent_log(recording()):
        problems.append(f"{LOG.name} differs from the recorded run; run `uv run siaga-eval tables`")
    readme = README if readme is None else readme
    if readme.exists():
        text = readme.read_text(encoding="utf-8")
        names = [m.group(2) for m in BLOCK.finditer(text)]
        if not names:
            problems.append("README.md has no `<!-- tables:begin NAME -->` blocks")
        try:
            if fill_readme(text) != text:
                problems.append("README.md tables differ from the result files; run `uv run siaga-eval tables`")
        except KeyError as e:
            problems.append(str(e))
    return problems
