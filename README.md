<div align="center">

# Siaga

**Siaga sorts messages sent during a disaster so that dispatchers read the urgent ones first, states how many urgent messages it may miss, and drafts the next assignment for a person to approve.**

[![backend](https://github.com/lidxgoesgiri/siaga/actions/workflows/backend.yml/badge.svg?branch=main)](https://github.com/lidxgoesgiri/siaga/actions/workflows/backend.yml)
[![frontend](https://github.com/lidxgoesgiri/siaga/actions/workflows/frontend.yml/badge.svg?branch=main)](https://github.com/lidxgoesgiri/siaga/actions/workflows/frontend.yml)
[![ml](https://github.com/lidxgoesgiri/siaga/actions/workflows/ml.yml/badge.svg?branch=main)](https://github.com/lidxgoesgiri/siaga/actions/workflows/ml.yml)
[![contracts](https://github.com/lidxgoesgiri/siaga/actions/workflows/contracts.yml/badge.svg?branch=main)](https://github.com/lidxgoesgiri/siaga/actions/workflows/contracts.yml)
[![Live demo](https://img.shields.io/badge/demo-live-FFD23F)](https://siaga-three.vercel.app)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue)](LICENSE)
[![Data: CC BY-NC-SA 4.0](https://img.shields.io/badge/data-CC%20BY--NC--SA%204.0-lightgrey)](https://creativecommons.org/licenses/by-nc-sa/4.0/)
![Rust 1.97](https://img.shields.io/badge/Rust-1.97-B7410E?logo=rust&logoColor=white)
![TypeScript 7](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)

**Live demo:** https://siaga-three.vercel.app · **Video (3:36):** https://youtu.be/amLYY-qzO-o · **Devpost:** [Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/)

No login needed.

![The Siaga console during a live replay of the Kerala floods: three drafts of the agent wait for a decision above the dispatcher's queue, next to the incident map, the α dial and the guarantee panel](frontend/src/landing/assets/console-preview.webp)

_The console on the hosted demo, ninety seconds into a replay of the Kerala floods at 300×._

</div>

## TL;DR

- **What it is.** A gate for disaster messages. A small classifier scores each message, and Siaga sends everything it cannot safely set aside to the dispatcher's queue, requests for help on top. The rest goes to a low-priority summary that stays searchable. When urgent reports gather at one place, an AI agent drafts one assignment from them, plain code checks every quote, number, name and place of the draft against the reports, and a person approves or dismisses it.
- **Who it is for.** Dispatchers who cannot read every message in time. An operator picks α, the share of urgent messages Siaga is allowed to miss.
- **Why it is different.** The limit is a statistical guarantee: with 95% confidence, at most α of urgent messages skip the queue, as long as new messages resemble the calibration data. No LLM decides what is hidden or who is sent: it may move a message up but never out, and its drafts assign nothing until a person approves.
- **How to check it.** The protocol was pre-registered, the tables on this page are generated from committed result files, and the demo replays real posts through a model trained without that disaster.

Built for the [Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/) in its build window, December 1–31, 2026. The evaluation and load numbers on this page are generated from result files committed to this repository (see [How the numbers get here](#how-the-numbers-get-here)).

## 🚨 The problem

In a disaster, the urgent posts arrive buried in everything else.

- **The flood.** In Hurricane Maria, 7,278 labelled tweets came in. 1,013 of them were urgent: someone hurt, missing or asking for help (13.9%, from `data/stats/hurricane_maria_2017.json`).
- **The dispatcher.** A dispatcher who reads everything in order reaches the urgent post late. It waits behind damage reports, sympathy and news.
- **The usual filters.** A keyword list or a classifier with a fixed threshold cuts the reading load, but neither says how many urgent messages it hides. At α = 5%, the keyword filter misses more urgent messages than the limit allows, and the fixed threshold misses a quarter of them (see [Evaluation](#-evaluation)).

## 🛟 How Siaga works

```mermaid
flowchart LR
  M[Message] --> C[Classifier<br/>scores s₀ and s₁]
  C -->|"s₀ ≥ τ₀ or s₁ ≥ τ₁"| Q[Dispatcher queue<br/>requests for help first]
  M -->|"trapped, send rescue, …"| Q
  C -->|otherwise| S[Low-priority summary<br/>searchable]
  Q -.->|requests for help| L[LLM]
  S -.->|borderline only| L
  L -.->|fields; promotion up only| Q
  Q -.->|two urgent reports at one place| A[Incident agent<br/>drafts one assignment]
  A -.-> K[Check in plain code<br/>every quote, number,<br/>name and place]
  K -.->|a claim is in no report| A
  K --> D[A person approves<br/>or dismisses]
  D -->|assigns the cited reports| Q
```

1. **Score.** A sentence embedding (`all-MiniLM-L6-v2`) and one logistic regression give each message two scores: s₀, how likely it is urgent, and s₁, how likely it is a request for help.
2. **Calibrate.** For each score Siaga picks a threshold τ on labelled messages the classifier never trained on. With 95% confidence, at most α of each kind falls below its threshold.
3. **Gate.** A message goes to the dispatcher's queue when either score clears its threshold. So does a message with a plain word of distress, such as "trapped" or "send rescue", whatever its score. The rest go to the low-priority summary, and the gate draws a random 3% of them as an audit sample.
4. **Order.** Likely requests for help lead the queue (s₁ of 0.5 or more), then come all other cards, in both parts the most likely urgent first. By s₀ alone the first cards of a flood are news of its death toll. From s₀ = 0.5 a card is labelled *Urgent*, under that *To check*. The line is set low so that little is missed, which is why most cards are there to be ruled out.
5. **Extract, upward only.** An LLM fills in structured fields for the requests for help and may move a borderline message up into the queue. It never moves one out.
6. **Draft.** Two likely urgent reports at one place open a case. An LLM agent reads the reports, may search the replay for more, and drafts one assignment for one team. Plain code compares the draft with the reports it cites: every quote word for word, every number, name and place. A draft with a claim that no report holds goes back with the reason. What passes waits for a person, who approves it, sends another team or dismisses it.

The gate decides queue or summary without the LLM. When the LLM is wrong, slow or down, the limit still holds and only the reading load changes; the drafts then come from rules, and say so.

## 📐 The guarantee, in plain words

The promise: with 95% confidence, at most α of urgent messages fall below their threshold, and at most α of requests for help fall below theirs. A message that clears either threshold goes to the queue. The words of distress and the LLM can only add messages to it, and the promise does not count on them: a miss is an urgent message under both thresholds, even when a word brought it to a person.

| Term | Plain meaning |
|---|---|
| α | The share of urgent messages Siaga is allowed to miss. The operator picks it: 2%, 5% or 10%. |
| P0, "urgent" | Three HumAID classes: `requests_or_urgent_needs`, `injured_or_dead_people` and `missing_or_found_people`. |
| τ | A threshold. There are two, one for all urgent messages and one for requests for help; the console draws them as one line. |
| Clopper–Pearson | An exact confidence bound for a rate. Siaga uses its upper bound on the miss rate. |
| δ | The chance that a bound fails: 5%, split between the two scores. That is the "95% confidence". |
| Leave-one-event-out (LOEO) | Hold out one disaster, train and calibrate on the others, test on the one held out. Repeat for each disaster. |
| Lockbox | One disaster kept out of every run and opened once, at the end. |

To set a threshold, Siaga scans upward from the lowest one and stops at the first whose Clopper–Pearson upper bound on the miss rate exceeds α. The threshold before it becomes τ.

> [!IMPORTANT]
> **The assumption.** New messages must resemble the calibration messages. A new disaster can break that, so the evaluation also holds out each disaster in turn (leave-one-event-out) and reports where the limit failed.

**When the assumption breaks, Siaga notices and responds.** During a run the guarantee panel measures the miss rate on the replayed messages, which all carry a dataset label; a dispatcher's "wrong class" replaces the label of its message. Corrections of messages without a dataset label are counted but not turned into a rate: dispatchers correct only what they disagree with, so corrections alone are no random sample. The bounds on that running rate are an *anytime-valid confidence sequence* (a beta-mixture test martingale with Ville's inequality), so they hold at every moment of the run however often they are read. A pointwise Clopper–Pearson bound checked after every message would cross α by chance in about 14% of runs instead of 2.5% (`backend/crates/core/src/stats.rs`, test `checking_after_every_positive_does_not_inflate_false_alarms`). When the lower bound rises above α, the alarm fires and the **shift guardrail** acts on its own: it lowers α to the next step where both guarantees are certified, which can only send more messages to people, and writes the evidence to the audit log. Hurricane Dorian (2019) is the event where this matters: held out of training, it missed 16.3% of urgent messages at α = 5%.

<!-- tables:begin headline -->
- **The limit.** With α = 5%, at most 5% of urgent messages skip the dispatcher's queue, with 95% confidence, as long as new messages resemble the calibration data. On the held-out test split Siaga missed 1.8% [1.3%, 2.5%] of urgent messages and 3.5% [2.1%, 5.5%] of requests for help.
- **The cost of the limit.** People read 56.6% of messages instead of all of them, 43.4% fewer.
- **A disaster it has never seen.** Trained and calibrated without the event, Siaga stayed within 5% on 16 of 18 events (pooled miss rate 1.8% [1.5%, 2.1%]), with people reading 65.3% of messages.
- **What a dispatcher meets first.** On the same held-out events 47.8% of the first 20 cards are requests for help and 67.5% are urgent, against 2.8% and 23.9% when the queue runs oldest first. Working from the top, a dispatcher has met 90% of the urgent messages after reading 31.4% of all messages, against 86.9% in order of arrival (median event; the queue of `hurricane_dorian_2019` holds fewer than 90% of them).
- **What the check on the agent catches.** We planted 349 errors in the 4 drafts the model wrote in the recorded run, one at a time, and the check in plain code sent back 336 of them. An item that nobody asked for gets past it (0 of 11), which is one reason why a person decides.
- **The data.** 76,484 labelled tweets from 19 disasters (HumAID): 74,604 in the 18 leave-one-event-out events and 1,880 in the lockbox event.

_Sources: `eval/results/in_distribution.json`, `eval/results/loeo.json`, `eval/results/queue_order.json`, `eval/results/agent_check.json` and `eval/results/lockbox.json`; brackets are 95% Clopper-Pearson intervals._
<!-- tables:end headline -->

## ✨ Features

| Feature | What it does |
|---|---|
| 🎞️ **Replay** | Plays a real disaster in its original order and rhythm, sped up. The Kerala floods (2018) at 300× are offered first; any other event or speed can be picked in the same form. |
| 🎚️ **The α dial** | Moves the line between 2%, 5% and 10%. An α change re-gates every unactioned message without touching a receipt. α values the calibration data cannot certify are disabled, with the reason. |
| **Guarantee panel** | Shows each guarantee's α, δ, τ, calibration counts and upper bound, next to the running miss rate with its anytime-valid bounds and how many labels came from dispatcher corrections. When that rate is above α but rests on too few labels to raise the alarm, the panel says so. |
| **Honest labels** | Requests for help lead the queue; then cards run from most to least likely urgent. *Urgent* means a score of 0.5 or more, *To check* anything under it. A card that only a word of distress brought in names the word. |
| 🛡️ **Shift guardrail** | When a guarantee's alarm fires, the server lowers α one certified step by itself, logs the evidence (`actor: guardrail`) and tells the console why. It never raises α. On by default; one switch per run. |
| 🧭 **Incident agent** | Turns the reports of one place into one assignment. Every step is on the screen: what it read, what it searched for, what the check sent back and why. Approving assigns the cited reports; each one leads to its card. |
| 🤖 **MCP server** | `POST /mcp` speaks the Model Context Protocol: eight read-only tools let an agent read events, a run, its guarantees, queue, incidents, drafts, receipts and summary. See [For agents](#-for-agents-the-mcp-server). |
| **Receipts** | Every decision has a receipt with its scores, thresholds, model and calibration versions and audit draw. A receipt never changes. |
| **Simulate LLM down** | Forces the LLM's circuit breaker open, on purpose. The badge changes and the guarantee panel still holds. |
| **Dispatcher actions** | Acknowledge a card, assign it to search and rescue, medical or logistics, or mark its class as wrong; each action can be undone for 5 seconds. Keyboard: `j`/`k` move, `a` acknowledge, `t` assign, `x` wrong class, `u` undo. |
| 📋 **Your own messages** | Paste up to 300 messages or open a CSV or text file, and the same gate sorts them: a queue, a map once a country is picked, drafts, and the result back as a CSV. No text goes to a language model unless the box for it is ticked; without one, rules write the drafts. The console says that nothing is measured on them, because nobody has labelled them. |
| **Try a message** | Type a single message during a replay and send it to the gate. It is decided out of turn, with a receipt. The console says whether it passed the line or which word of distress brought it in, and opens its card. |
| **Searchable summary** | Messages below the line fold into a summary with counts per class and a search box. |
| 🗺️ **Incident map** | Queued messages with a place cluster into incidents on a MapLibre map. Red marks places with a likely urgent card that nobody has acted on. |
| **Offline geocoding** | Place names resolve against GeoNames `cities15000`, held in memory. No external API. |
| **LLM fields** | Requests for help show the LLM's urgency, needs, location and contact, and say when the answer came from the cache. |
| 📼 **Recorded-run fallback** | While the server wakes up or is busy, the console plays a real recorded run and labels every card "recorded run". |
| **Webhook ingest** | `POST /v1/messages` feeds messages from any source into a run, with a bearer token, deduplication, size and rate limits. |

## 💼 Putting it to work

Siaga is a research demo; no agency uses it. This is what running it at a desk would take.

| Question | Answer |
|---|---|
| **Who runs it** | A desk that gets more messages in a disaster than it can read in time: an emergency operations centre, an aid organisation's hotline, the outage desk of a utility. |
| **What they gain** | On held-out disasters, 90% of the urgent messages after 31.4% of the reading instead of 86.9% (median event). At ten seconds a message, which is an assumption, that is 6.6 hours instead of 17.7 for the 7,278 messages of Hurricane Maria. Then a draft of who to send where, with the words it relies on. |
| **What they bring** | Past messages they have labelled. The limit holds for messages like the ones it was calibrated on, so each desk calibrates on its own. 72 of its own requests for help certify both guarantees at α = 5%, 183 at 2% and 36 at 10%, with the line under the lowest of them. More labels let the line rise: the calibration here has 1,041 urgent messages, 259 of them requests for help, and leaves 38 and 6 under the line at 5%. |
| **How messages get in** | A list in the console, or a program that posts to the webhook. The hosted demo takes 300 messages a run and stops a run after an hour; on a server of its own a desk feeds as many as it wants and sets the hours itself (`SIAGA_RUN_MAX_PLAY_S`, `SIAGA_RUN_TTL_S`). |
| **What it costs to run** | The gate makes no paid call, and the hosted demo runs on a tenth of a CPU and 512 MB. The LLM is optional: 0.0020 Adaption credits per 1,000 messages for promotion at α = 5%, and at most four answers per case for the agent. |
| **What a price could rest on** | A fee per desk and the calibration on its messages. A message costs next to nothing, so a disaster that multiplies the volume does not multiply the bill. |
| **What is still missing** | A model a paying desk may use: HumAID's licence (CC BY-NC-SA 4.0) is non-commercial, so that desk trains on its own labels (the code is MIT; `ml/src/siaga_ml/humaid.py` reads HumAID's files, another source needs a reader like it). Sign-in, roles, and a link to a dispatch system. |

## 🎭 What is real and what is simulated

| Part | Status | Details |
|---|---|---|
| Messages | **Real** | 76,484 labelled tweets from 19 disasters of 2016–2019 ([HumAID](https://huggingface.co/datasets/QCRI/HumAID-events)). The demo replays them in their original order and rhythm (send times come from the tweet ids), sped up. Some events have holes of hours or days in which nothing was collected; a gap of more than half an hour is played as half an hour. Nothing is read live from social media. |
| Classifier and thresholds | **Real** | Trained and calibrated offline on HumAID. The replay of an event uses the model trained without that event, so what the demo shows is out of sample. A visitor's own messages get the final model, trained on the 18 events outside the lockbox. |
| A visitor's own messages | **Real, not measured** | They go through the same gate, map and drafts as a replay. They carry no labels, so the console shows no miss rate for them, and the limit holds only as far as they resemble the posts of those 18 events. The practice list in the form is 48 made-up messages of a typhoon drill. |
| Embeddings | **Real** | `all-MiniLM-L6-v2` (ONNX) inside the Rust server, the same model the training used. Scores match Python within 1e-5 on 2,000 messages (`data/parity/final.json`, checked in CI). |
| Running miss rate in the console | **Dataset labels, corrected by dispatchers** | Computed from the dataset's labels; a dispatcher's "wrong class" replaces the label of its message. Messages without a dataset label (webhook, typed) are not measured: in production a random audit sample with a verdict on every card would be needed, and the guardrail does not act without one. |
| LLM extraction and promotion | **Real on the hosted demo** | `nemotron-SEA-LION-v4.8-120b-a12b`, an open model hosted by Adaption, answers against a JSON schema; each extraction names the model that answered. The daily cap is in the note below. When Adaption cannot answer, the server asks Gemini, Groq and OpenRouter in that order, each only if its key is set. That fallback is tested against a mock provider, not on the hosted demo. |
| Incident agent | **Real on the hosted demo** | The same model answers one step at a time. The check and the rules that step in without a model are plain code (`backend/crates/core/src/agent.rs`). The three teams are demo roles: an approval is stored next to the gate's receipt and is sent to nobody. |
| "Simulate LLM down" | **Simulated, on purpose** | A switch in the console that forces the LLM's circuit breaker open. |
| LLM-only baseline (B2), Siaga with LLM promotion | **Real, on 500 messages** | One run on Dec 22, 2026 with `nemotron-SEA-LION-v4.8-120b-a12b`, hosted by Adaption. Both methods and the gate alone were measured on the same leave-one-event-out messages, drawn with a committed seed; 69 are urgent and 23 ask for help, so the intervals are wide (`eval/results/llm_only.json`, `eval/results/siaga_llm.json`). |
| Recorded run | **Real, recorded** | The first 280 seconds of `kerala_floods_2018` at 300× on the hosted demo with the LLM on, saved to `frontend/public/data/recorded-run.ndjson`. Nobody decided on its drafts. The console offers it while the server wakes up or is busy, and labels every card "recorded run". |
| Load test | **Real, on the build machine** | Real `oha` runs against the real server and Postgres, on the build machine (not the hosted instance), with generated messages. |
| Place names and incidents | **Real** | Offline geocoding against GeoNames `cities15000`; incidents are clusters of queued messages. |
| Cost per 1,000 messages | **Measured, at list price** | From the tokens of that run, in Adaption's credits: 0.0214 for the LLM alone, 0.0020 for LLM promotion at α = 5%. Adaption publishes no dollar value for a credit. The classifier path makes no paid API calls. |

> [!NOTE]
> **The LLM quota.** The server caps itself at 50 requests a day by default (`SIAGA_LLM_PER_DAY`). One replay may use 20 of them, 12 of which are kept back for the incident agent and typed messages. Answers are kept in Postgres by the hash of the question, and every replay of an event at the same α asks the same questions, so a post or a case the model has answered once costs no request later; those cards say "LLM answer cached", those drafts "cache". When the quota is spent or the provider fails, the LLM badge says so, cards show no LLM fields and rules write the drafts.

## 🧪 Evaluation

The protocol is pre-registered in [`eval/PREREGISTRATION.md`](eval/PREREGISTRATION.md), committed before any model was trained. It fixes the classes, the α grid, δ, the splits, the baselines and the lockbox event, which was drawn with a committed seed and opened once at the end. The evaluation refuses to run without that commit. The first run started seven seconds after it (`generated_at` in a result file is the start of its run), and its results were committed 54 minutes later.

| Setting | In plain words |
|---|---|
| In-distribution | Train, calibrate and test on separate splits of the same 18 events. The guarantee covers this setting and no other. |
| Leave-one-event-out | Each of the 18 events is held out once. The model and thresholds come from the other 17, then run on the held-out event. |
| Lockbox | `midwestern_us_floods_2019`, tested once with the final model. |

Baselines run on the same messages:

| Baseline | What it is | Status |
|---|---|---|
| B1 | A keyword filter whose word list is in the pre-registration | Run |
| B2 | An LLM alone | Run, on 500 of the messages |
| B3 | The classifier with a fixed 0.5 threshold | Run |
| B4 | Siaga: the classifier with calibrated thresholds | Run |
| B4 with LLM promotion | Siaga with the LLM moving borderline messages up | Run, on the same 500 |

Read together:

- The keyword filter misses more urgent messages than the limit allows, and the fixed 0.5 threshold misses a quarter of them.
- The calibrated thresholds stay under α and pay for it in reading load, which grows as α shrinks.
- Two of the 18 held-out disasters went over α = 5%. That is the assumption failing on new data, and it is why the console tracks the running miss rate.
- An LLM alone makes people read little and misses a lot: 16 of 69 urgent messages (23.2%) on a sample of 500, with 15.6% read. On the same messages Siaga at α = 5% missed 1, with 63.0% read. The LLM's label has no threshold to move, so nothing says in advance how much it will miss.
- LLM promotion changed little. Of the messages just under the line it moved up none of 20 at α = 5% and 3 of 17 at α = 10%, one of them urgent. What the LLM adds in the demo is the fields on the cards and the agent's drafts.
- The agent changes more. In the recorded run its 4 drafts cite 12 posts. The classifier had scored 6 of them under 0.5, so the queue did not mark them urgent, and 5 of those 6 are urgent by the dataset's labels.

<details>
<summary><b>All evaluation tables</b>: in-distribution, leave-one-event-out, per held-out event, lockbox, the LLM on 500 messages</summary>

<!-- tables:begin eval -->
Missed = share of positives the gate sends to the low-priority summary (false negative rate), with 95% Clopper-Pearson intervals. Read by people = share of all messages sent to the queue. The guarantee covers in-distribution data only; leave-one-event-out shows what happens on a new disaster.

### In-distribution (test split of the 18 non-lockbox events)

| Method | Missed P0 (95% CI) | Missed requests (95% CI) | Read by people | P0 share of queue |
|---|---|---|---|---|
| Keyword filter (B1) | 6.7% [5.6%, 7.9%] | 6.4% [4.5%, 8.9%] | 41.2% | 31.1% |
| Classifier, threshold 0.5 (B3) | 25.2% [23.3%, 27.2%] | 63.9% [59.5%, 68.0%] | 11.9% | 86.0% |
| Siaga, calibrated (B4) at α = 2% | 0.1% [0.0%, 0.4%] | 0.2% [0.0%, 1.1%] | 86.2% | 15.9% |
| Siaga, calibrated (B4) at α = 5% | 1.8% [1.3%, 2.5%] | 3.5% [2.1%, 5.5%] | 56.6% | 23.8% |
| Siaga, calibrated (B4) at α = 10% | 3.1% [2.4%, 4.0%] | 6.1% [4.2%, 8.5%] | 46.5% | 28.6% |

Classifier on the same test split: macro-F1 0.691, accuracy 0.724 (10 HumAID classes, n = 14787).

_Source: `eval/results/in_distribution.json`, commit `42776ee8c615`, generated 2026-12-04T03:49:54Z._

### Leave-one-event-out (18 events, each held out once; lockbox `midwestern_us_floods_2019` excluded)

| Method | Missed P0, pooled (95% CI) | Events above α | Missed requests, pooled (95% CI) | Read by people |
|---|---|---|---|---|
| Keyword filter (B1) | 6.8% [6.3%, 7.3%] | n/a | 6.0% [5.1%, 7.0%] | 41.5% |
| Classifier, threshold 0.5 (B3) | 30.9% [30.0%, 31.8%] | n/a | 71.5% [69.7%, 73.2%] | 10.9% |
| Siaga, calibrated (B4) at α = 2% | 0.4% [0.3%, 0.5%] | 1 of 18 | 0.9% [0.6%, 1.3%] | 85.3% |
| Siaga, calibrated (B4) at α = 5% | 1.8% [1.5%, 2.1%] | 2 of 18 | 2.5% [2.0%, 3.2%] | 65.3% |
| Siaga, calibrated (B4) at α = 10% | 4.8% [4.4%, 5.3%] | 2 of 18 | 6.7% [5.8%, 7.8%] | 47.1% |

_Source: `eval/results/loeo.json`, commit `42776ee8c615`, generated 2026-12-04T03:49:54Z._


### Siaga at α = 5%, per held-out event (P0)

| Event | Messages | P0 | Missed P0 (95% CI) | Above α | Read by people |
|---|---|---|---|---|---|
| `california_wildfires_2018` | 7376 | 2204 | 1.9% [1.4%, 2.6%] | no | 67.2% |
| `canada_wildfires_2016` | 2242 | 20 | 0.0% [0.0%, 16.8%] | no | 55.2% |
| `cyclone_idai_2019` | 3933 | 595 | 3.9% [2.5%, 5.7%] | no | 72.9% |
| `ecuador_earthquake_2016` | 1563 | 646 | 0.3% [0.0%, 1.1%] | no | 80.4% |
| `greece_wildfires_2018` | 1515 | 540 | 0.4% [0.0%, 1.3%] | no | 81.8% |
| `hurricane_dorian_2019` | 7613 | 239 | 16.3% [11.9%, 21.6%] | yes | 38.4% |
| `hurricane_florence_2018` | 6264 | 351 | 1.1% [0.3%, 2.9%] | no | 54.7% |
| `hurricane_harvey_2017` | 9112 | 1031 | 1.7% [1.0%, 2.7%] | no | 63.1% |
| `hurricane_irma_2017` | 9399 | 1020 | 0.9% [0.4%, 1.7%] | no | 61.8% |
| `hurricane_maria_2017` | 7278 | 1013 | 0.6% [0.2%, 1.3%] | no | 72.1% |
| `hurricane_matthew_2016` | 1654 | 277 | 0.0% [0.0%, 1.3%] | no | 80.5% |
| `italy_earthquake_aug_2016` | 1201 | 204 | 0.0% [0.0%, 1.8%] | no | 66.1% |
| `kaikoura_earthquake_2016` | 2195 | 129 | 0.0% [0.0%, 2.8%] | no | 54.4% |
| `kerala_floods_2018` | 7984 | 953 | 0.3% [0.1%, 0.9%] | no | 87.0% |
| `maryland_floods_2018` | 742 | 196 | 8.2% [4.7%, 12.9%] | yes | 54.9% |
| `pakistan_earthquake_2019` | 1958 | 420 | 3.6% [2.0%, 5.8%] | no | 67.7% |
| `puebla_mexico_earthquake_2017` | 2015 | 315 | 1.0% [0.2%, 2.8%] | no | 77.4% |
| `srilanka_floods_2017` | 560 | 80 | 1.2% [0.0%, 6.8%] | no | 80.4% |

_Source: `eval/results/loeo.json`, commit `42776ee8c615`, generated 2026-12-04T03:49:54Z._

### Lockbox `midwestern_us_floods_2019` (opened once, protocol commit `4e0b2e773ab9`)

| Method | Missed P0 (95% CI) | Missed requests (95% CI) | Read by people |
|---|---|---|---|
| Keyword filter (B1) | 10.9% [3.6%, 23.6%] | 10.9% [3.6%, 23.6%] | 42.2% |
| Classifier, threshold 0.5 (B3) | 89.1% [76.4%, 96.4%] | 89.1% [76.4%, 96.4%] | 1.8% |
| Siaga, calibrated (B4) at α = 2% | 0.0% [0.0%, 7.7%] | 0.0% [0.0%, 7.7%] | 90.2% |
| Siaga, calibrated (B4) at α = 5% | 2.2% [0.1%, 11.5%] | 2.2% [0.1%, 11.5%] | 55.7% |
| Siaga, calibrated (B4) at α = 10% | 2.2% [0.1%, 11.5%] | 2.2% [0.1%, 11.5%] | 42.9% |

_Source: `eval/results/lockbox.json`, commit `4e0b2e773ab9`, generated 2026-12-04T04:43:48Z._

### What a dispatcher meets first (18 held-out events, α = 5%)

| Order of the queue | Requests for help among the first 20 cards | Urgent among the first 20 | Requests among the first 100 | Urgent among the first 100 |
|---|---|---|---|---|
| Requests for help first, as in the console | 47.8% | 67.5% (lowest event 25.0%) | 25.5% | 73.2% (lowest event 10.0%) |
| Most likely urgent first | 2.2% | 94.7% (lowest event 30.0%) | 2.9% | 88.1% (lowest event 10.0%) |
| Oldest first | 2.8% | 23.9% (lowest event 0.0%) | 3.5% | 24.4% (lowest event 1.0%) |

The lowest event in the console's order is `hurricane_florence_2018` among the first 20 cards (351 urgent messages in all) and `canada_wildfires_2016` among the first 100 (20). By the urgency score alone more of the first cards are urgent, but nearly all of those tell of people hurt, dead or missing, and hardly one asks for help. The order was chosen on these same events.

A dispatcher who works from the top has met 90% of an event's urgent messages after reading 31.4% of its messages in the median event, 51.1% at most; the whole queue is 65.7%. In order of arrival it takes 86.9% in the median event, 77.6% at least. The queue of `hurricane_dorian_2019` holds fewer than 90% of its urgent messages, so it is not in that median. The label *Urgent* is right on 87.1% of its cards and is on 69.1% of the urgent messages. Words of distress bring 320 more messages into the queue, 9 of them labelled urgent: 183 missed urgent messages become 174.

Added after the pre-registered runs, as an amendment to the pre-registration says.

_Source: `eval/results/queue_order.json`, commit `52e7a80ce58b`, generated 2026-12-26T10:45:36Z._

### What the check on the agent catches (4 drafts of the recorded run)

| Error | Planted | Sent back |
|---|---|---|
| A wrong number, one more or a zero more | 18 | 18 |
| A name out of another draft | 36 | 36 |
| The place of another draft | 12 | 12 |
| A quote with one word left out | 199 | 199 |
| A quote credited to another report | 65 | 65 |
| Another team | 8 | 6 |
| An item that no report names | 11 | 0 |

The check sent back 0 of the drafts as the model wrote them. The 2 wrong teams it let through also handle one of the draft's needs. It looks up quotes, numbers, names and the place in the reports and does not read sense, so an item that nobody asked for gets past it. `siaga-cli planted-errors` counts this, without a language model.

_Source: `eval/results/agent_check.json`, commit `6019793a2713`, generated 2026-12-26T09:46:18.776Z._

### The LLM on the same 500 messages (B2 and B4 with LLM promotion)

| Method | Missed P0 (95% CI) | Missed requests (95% CI) | Read by people | Messages sent to the LLM per 1,000 | Tokens per 1,000 | Cost per 1,000 |
|---|---|---|---|---|---|---|
| LLM only (B2), `nemotron-SEA-LION-v4.8-120b-a12b` | 23.2% [13.9%, 34.9%] | 30.4% [13.2%, 52.9%] | 15.6% | 1000.0 | 193,652 | 0.0214 credits |
| Siaga (B4) at α = 2% | 0.0% [0.0%, 5.2%] | 0.0% [0.0%, 14.8%] | 87.2% | 0 | 0 | 0 |
| Siaga with LLM promotion at α = 2%, `nemotron-SEA-LION-v4.8-120b-a12b` | 0.0% [0.0%, 5.2%] | 0.0% [0.0%, 14.8%] | 87.2% | 14.0 | 4,182 | 0.0007 credits |
| Siaga (B4) at α = 5% | 1.4% [0.0%, 7.8%] | 0.0% [0.0%, 14.8%] | 63.0% | 0 | 0 | 0 |
| Siaga with LLM promotion at α = 5%, `nemotron-SEA-LION-v4.8-120b-a12b` | 1.4% [0.0%, 7.8%] | 0.0% [0.0%, 14.8%] | 63.0% | 40.0 | 11,960 | 0.0020 credits |
| Siaga (B4) at α = 10% | 10.1% [4.2%, 19.8%] | 8.7% [1.1%, 28.0%] | 43.4% | 0 | 0 | 0 |
| Siaga with LLM promotion at α = 10%, `nemotron-SEA-LION-v4.8-120b-a12b` | 8.7% [3.3%, 18.0%] | 4.3% [0.1%, 21.9%] | 44.0% | 34.0 | 10,294 | 0.0017 credits |

_Source: `eval/results/llm_only.json`, commit `773df4bc7f8f`, generated 2026-12-22T15:16:25Z._ _Source: `eval/results/siaga_llm.json`, commit `69bb76d4cf81`, generated 2026-12-22T14:39:07Z._
<!-- tables:end eval -->

</details>

### How the numbers get here

- **Generated.** `cd ml && uv run siaga-eval tables` writes three blocks of this page from `eval/results/*.json` and `loadtest/results/*.json`: the headline numbers under [The guarantee, in plain words](#-the-guarantee-in-plain-words), the evaluation tables above and the load table under [Scale](#-scale).
- **Checked.** `uv run siaga-eval tables --check` (also a test in `ml/tests/test_tables.py`, run by CI) fails when this README differs from what the result files produce.
- **Raw.** Per-event results are in `eval/results/loeo_details.json`.

## ⚡ Scale

Load tests with `oha` against `POST /v1/messages` (the webhook ingest), three scenarios: steady load, a 10× spike, and the same spike with the LLM simulated down.

<!-- tables:begin load -->
| Scenario | Rate, duration | LLM | Requests | Errors | Latency p50 / p95 / p99 | Distinct messages stored | Decided | Peak queue | Drain |
|---|---|---|---|---|---|---|---|---|---|
| `steady` | 50/s for 300 s | on | 15,000 | 0 | 1.4 / 2.2 / 3.4 ms | 9,892 | 9,892 | 1 | under 1 s |
| `spike_10x` | 500/s for 60 s | on | 30,000 | 0 | 3.1 / 8.6 / 11.9 ms | 19,740 | 19,740 | 12,073 | 83 s |
| `spike_10x_llm_off` | 500/s for 60 s | off | 30,000 | 0 | 1.9 / 4.4 / 7.2 ms | 19,706 | 19,706 | 11,302 | 78 s |

Measured on the build machine, not on the hosted instance: Intel(R) Xeon(R) Processor @ 2.30GHz, 4 vCPUs, 15.71 GB RAM, Linux 6.18.44-fc-v1252. Tool: oha 1.17.0, against `POST /v1/messages`.

_Source: `loadtest/results/{steady,spike_10x,spike_10x_llm_off}.json`, commit `855bce531cc1`._
<!-- tables:end load -->

- **Requests and distinct messages.** "Requests" counts every request `oha` sent. It repeats some message bodies, which the server deduplicates, so "Distinct messages stored" is lower. Every stored message got a decision.
- **Why ingest stays fast in a spike.** Ingest only stores the message and a job in one transaction. The gate works through the backlog afterwards ("Drain").
- **The LLM in the "on" runs.** No OpenRouter key was set on the build machine, so the LLM path was enabled but sent no requests.
- **Not measured.** The hosted instance (Render free tier, 0.1 CPU).

## 🏗️ Architecture

```mermaid
flowchart LR
  subgraph Sources
    R[Replay of a HumAID event]
    W[Webhook<br/>POST /v1/messages]
    T[Console:<br/>try a message]
  end
  R & W & T --> I[Ingest<br/>dedup, size and rate limits]
  I -->|message + gate job,<br/>one transaction| PG[(Postgres<br/>messages, job queue,<br/>receipts, run log)]
  PG -->|SKIP LOCKED| G[Gate workers<br/>MiniLM embedding,<br/>classifier, thresholds]
  G -->|above the line,<br/>or a word of distress| Q[Dispatcher queue<br/>requests for help first]
  G -->|below the line| S[Low-priority summary]
  G -->|random 3% below the line| A[Audit lane]
  Q -.->|requests for help| L[LLM worker<br/>Adaption, Gemini,<br/>Groq, OpenRouter,<br/>breakers, quotas]
  S -.->|borderline only| L
  L -.->|fields; promotion up only| Q
  Q --> C[Geocoding and incidents<br/>GeoNames, clustering]
  C -.->|two likely urgent reports| D[Incident agent<br/>search, draft,<br/>check in plain code]
  D -.->|a person approves| Q
  PG -->|LISTEN/NOTIFY| E[SSE stream] --> UI[Console<br/>queue, map, α dial,<br/>guarantee panel]
  PG --> M[Guarantee monitor<br/>anytime-valid bounds]
  M -->|alarm| GR[Shift guardrail<br/>lower α one step, audit log]
  GR -->|tighter line| G
  PG --> MCP[MCP server<br/>POST /mcp, read-only tools] --> AG[Agents]
```

Dashed lines are the LLM. It sits outside the decision path: the gate decides queue or summary without it.

| Part | Where | Notes |
|---|---|---|
| Guardrail and MCP | `backend/crates/server` (`guardrail.rs`, `mcp.rs`) | The guardrail runs in the guarantee ticker and changes α in one transaction with its audit entry and events; the MCP server answers JSON-RPC 2.0 over Streamable HTTP from the same read models as `/v1`. |
| API, workers, SSE | `backend/crates/server` (axum, tokio, sqlx) | One binary. Jobs use `FOR UPDATE SKIP LOCKED` with leases, so a crashed worker's job is claimed again; receipts are immutable and inserted idempotently. `/healthz`, `/readyz`, Prometheus `/metrics`, JSON logs with a trace id per message. |
| Gate | `backend/crates/core` | fastembed (ONNX Runtime) on one dedicated thread with micro-batches, logistic regression and softmax, Clopper–Pearson bounds (statrs), audit draw recorded per receipt. |
| LLM | `backend/crates/llm` | Adaption, Gemini, Groq and OpenRouter, asked in that order when their keys are set, with a JSON schema, one repair attempt, a circuit breaker per provider, per-minute, per-run and per-day caps counted in Postgres, answers cached by text hash in memory and in Postgres; the message text is treated as data. |
| Incident agent | `backend/crates/core/src/agent.rs`, `backend/crates/server/src/drafts.rs` | One job per case: at most four answers of the model and one search, every step saved as it happens, so the console shows it live and a restarted server starts the case over. The check, the rules and the state changes are plain code; two people who decide the same draft at once get one decision and one conflict. |
| Geocoding and incidents | `backend/crates/geo` | GeoNames `cities15000` in memory, and incident clustering; no external API. |
| Contract types | `backend/crates/contract` | Serde types for every schema in `contracts/schemas/`; a test round-trips every fixture. |
| CLI | `backend/crates/cli` | `siaga-cli embed` (embeddings for training, the same code as the server), `siaga-cli score` (parity check) and `siaga-cli planted-errors` (what the check on the agent catches). |
| Training and evaluation | `ml/` (Python, uv) | scikit-learn, Clopper–Pearson thresholds, leave-one-event-out, baselines, the README tables. |
| Protocol and results | `eval/` | The pre-registration and the result files the tables are generated from. |
| Console and landing | `frontend/` (React, Vite, MapLibre GL) | A static site; the console streams one run over SSE. |
| Contracts | `contracts/` | JSON Schemas, OpenAPI and AsyncAPI; every committed data file is validated against them in CI. |
| Load tests | `loadtest/` | The `oha` scenarios, their runner and the committed results. |
| Local database | `infra/` | Docker Compose for a local Postgres. |

Deployment: the API image is built and tested in GitHub Actions, pushed to GHCR and deployed to Render, with its Postgres on Neon. The landing and console are a static site on Vercel. Steps are in [`.github/DEPLOY.md`](.github/DEPLOY.md).

## 🧰 Tech stack

| Layer | Stack |
|---|---|
| Server | Rust 1.97, axum, tokio, sqlx, Postgres (tested on 16, hosted on 18) |
| Gate | fastembed (ONNX Runtime) with `all-MiniLM-L6-v2`, logistic regression, statrs |
| LLM | An open model hosted by Adaption, Gemini, Groq or free OpenRouter models, answers against a JSON schema |
| Training and evaluation | Python 3.12+, uv, scikit-learn, NumPy, SciPy, fastembed |
| Console and landing | React 19, React Router 8, TypeScript 7, Vite 8, Tailwind CSS 4, MapLibre GL, Motion, Lenis |
| Tests and lints | cargo test, clippy, rustfmt, Vitest 5, Playwright with axe, oxlint, pytest, ruff |
| Contracts | JSON Schema 2020-12, OpenAPI 3.1, AsyncAPI 3.0 |
| Map and places | OpenFreeMap tiles (OpenMapTiles schema, OpenStreetMap data), GeoNames `cities15000` |
| Hosting and CI | GitHub Actions, GHCR, Render, Neon, Vercel, Docker |
| Load test | `oha` 1.17.0 |

## 🎮 Demo walkthrough

Open the live URL in a private window. The landing explains the method with the real evaluation data. **Open live console** offers a replay of the Kerala floods (2018) at 300×, and any other event or speed can be picked in the same form.

1. **Replay.** Messages arrive at their original pace, sped up. Those above the τ line fill the queue, requests for help on top, the rest fold into the summary, and incidents appear on the map.
2. **The α dial.** Moving α from 10% to 2% lowers the line: the queue grows and the share people read goes up. α values the calibration data cannot certify are disabled, with the reason.
3. **Simulate LLM down.** The breaker opens, the badge changes, and the guarantee panel still holds, because the gate never needed the LLM.
4. **Dispatcher actions.** Acknowledge a card, assign it to search and rescue, medical or logistics, or mark its class as wrong. "Undo" takes an action back for 5 seconds; after that it is stored next to the gate's receipt, which never changes.
5. **Decide a draft.** After a few seconds the first draft stands above the queue. Open its steps to see what the agent read and what the check sent back, press a cited report to see its card, then approve it, send another team or dismiss it. A line under a report says when the queue had it only as "To check": the classifier had scored it low, and the agent put it forward.
6. **Try a message.** Type a message of your own under the controls and send it to the gate. It is decided like any other post, with a receipt, and the console says whether it passed the line. Try "Bridge collapsed with cars on it, send rescue": its scores leave it under the line at α = 5%, and the word brings it to the queue.
7. **Your own messages.** On the start screen choose *Sort your own messages*, then *Use a practice list*, or paste a list of your own. The queue, the map and the drafts come from that list, and *Download the result (CSV)* gives it back in reading order.
8. **The shift guardrail.** Replay Hurricane Dorian (2019) at α = 10%. As its urgent posts slip below the line, the guarantee panel's lower bound climbs past α, the alarm fires, and the guardrail lowers α by itself, step by step, with the evidence in the panel.

## 🤖 For agents: the MCP server

`POST /mcp` is a read-only [Model Context Protocol](https://modelcontextprotocol.io) server (Streamable HTTP, JSON-RPC 2.0, protocol `2025-06-18`). Its eight tools read the same models as the REST API, share its per-IP rate limit, and never change a run or a receipt.

| Tool | What it returns |
|---|---|
| `siaga_list_events` | The replayable events and the α options their calibration certifies |
| `siaga_get_run` | A run's status, progress, α, LLM state and guardrail switch |
| `siaga_get_guarantee` | Both guarantees: τ, the calibrated bound, the running miss rate with anytime-valid bounds, the alarm |
| `siaga_get_queue` | The top cards of the queue, requests for help first, with the LLM's fields |
| `siaga_get_incidents` | Incidents on the map and their unactioned urgent cards |
| `siaga_get_drafts` | The incident agent's drafts: the reports it read, the words it cites, every step, and what a person decided |
| `siaga_inspect_receipt` | The immutable receipt of one decision |
| `siaga_search_summary` | Messages below the line, searchable and paged |

A run id comes from `POST /v1/runs` or from the console's controls.

```bash
API=https://siaga-api-p38h.onrender.com
curl -s $API/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
curl -s $API/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"siaga_get_guarantee","arguments":{"run_id":"<run id>"}}}'
```

An MCP client that speaks Streamable HTTP connects with the URL alone, for example in an `mcp.json`:

```json
{ "mcpServers": { "siaga": { "type": "http", "url": "https://siaga-api-p38h.onrender.com/mcp" } } }
```

The MCP Inspector works too: `npx @modelcontextprotocol/inspector`, transport "Streamable HTTP", URL `…/mcp`.

> [!TIP]
> **Server asleep?** While the server wakes up (about a minute on the free tier), when every replay slot is taken, or when it cannot be reached, **Watch a recorded run** plays the recorded run described above.

## 🛠️ Reproduce and develop

**Requirements**

- GNU make and [uv](https://docs.astral.sh/uv/)
- [rustup](https://rustup.rs/) (the toolchain is pinned in `backend/rust-toolchain.toml`)
- Node.js 22.22.2 or newer with pnpm 10
- Postgres 16, or Docker for `make db`
- [`oha`](https://github.com/hatoo/oha) for the load test

**Reproduce the evaluation**

```bash
git clone https://github.com/lidxgoesgiri/siaga.git && cd siaga
make eval          # downloads HumAID and the embedding model, trains, calibrates, evaluates, writes the tables
git diff --stat    # what changed against the committed results
```

- `make eval` took 73 minutes on a 4-vCPU machine (most of it embedding 76,484 messages on the CPU), with about 220 MB of downloads in `data/raw/` and 400 MB of Python packages.
- It rewrites the committed result files with a new timestamp and commit. On a clean clone of this repository every number in the tables, the models and the calibration files came out identical, and only those two fields changed.
- It refuses to run without the pre-registration, and it never opens the lockbox (`uv run siaga-eval lockbox --confirm`, which refuses once `eval/results/lockbox.json` exists).

**Reproduce the load test**

```bash
cargo install oha --locked --version 1.17.0
make db                                  # Postgres on :5432 (Docker), or point DATABASE_URL at your own
export DATABASE_URL=postgres://siaga:siaga@localhost:5432/siaga
export SIAGA_INGEST_TOKEN=$(openssl rand -hex 16)
SIAGA_RATE_PER_IP=1000000 make api-release &   # the server on :8080; wait until /readyz says ready
make load                                # three scenarios, about 13 minutes; writes loadtest/results/
```

- `SIAGA_RATE_PER_IP` lifts the per-client limit (600 requests a minute by default), which would otherwise measure the limiter instead of the pipeline.
- With `psql` on the path and `DATABASE_URL` set, `make load` also counts the decisions stored, the peak queue and the drain time.

**Run it locally**

```bash
(cd frontend && pnpm install)             # once
(cd ml && uv sync)                        # once; cargo fetches the Rust crates on first build
cp backend/.env.example backend/.env      # once; make api reads it
make db                                   # Postgres on port 5432
make api                                  # the API on port 8080
make web                                  # the frontend dev server, proxying API calls to port 8080
```

**Every Makefile target**

| Command | What it does |
|---|---|
| `make db` | Starts Postgres on port 5432 |
| `make api` | Runs the API on port 8080 (reads `backend/.env` when it exists) |
| `make api-release` | The same, optimised: use it for `make load` |
| `make web` | Runs the frontend dev server, proxying API calls to port 8080 |
| `make test` | Rust, frontend and Python tests |
| `make lint` | rustfmt, clippy, oxlint, `tsc` and ruff |
| `make contracts` | Checks every data file against its schema, the fixtures against their generator, and both type sets against the schemas |
| `make eval` | The evaluation, from download to tables |
| `make load` | The three load test scenarios; needs a running server, `oha` and `SIAGA_INGEST_TOKEN` |
| `make image` | Builds the API image as CI does (needs Docker) |
| `make smoke` | Playwright smoke test of a deployment: `SIAGA_WEB_URL=... SIAGA_API_URL=... make smoke` |
| `make parity` | Rust scores against the Python golden files in `data/parity/` |
| `make tau` | Thresholds recomputed from the committed calibration scores equal `data/calibration/` |
| `make ops` | Tests of `loadtest/` and `scripts/` |

Each folder's README has its own commands: [`backend/`](backend/README.md), [`backend/crates/server/`](backend/crates/server/README.md), [`frontend/`](frontend/README.md), [`ml/`](ml/README.md), [`loadtest/`](loadtest/README.md) and [`contracts/`](contracts/README.md).

## 🔁 CI/CD

Ten GitHub Actions workflows. "Changes" means a pull request or a push to `main` that touches those paths.

| Workflow | Runs on | What it checks |
|---|---|---|
| `backend` | Changes to `backend/` or `contracts/` | rustfmt, clippy with warnings as errors, the workspace tests against Postgres 16, a test of the real embedding model, and that the committed sqlx query data matches the queries and the migrations |
| `frontend` | Changes to `frontend/` or `contracts/` | Contract types against the schemas, oxlint, `tsc`, unit tests, and the production build, which fails if fixture data would ship. Playwright runs the console end to end at 375, 768 and 1440 px, each with and without reduced motion, with axe |
| `ml` | Changes to `ml/`, the data and result folders, or this README | ruff, pytest (with the README tables check and the contract check of every committed data file), and every τ recomputed from the calibration scores |
| `contracts` | Every pull request and push to `main` | Every data file against its schema in production mode, the fixtures against their generator, an OpenAPI lint and an AsyncAPI validation |
| `regression` | Every pull request and push to `main` | Rust scores match Python's on the golden message set (tolerance 1e-5), and τ recomputed from the committed calibration scores equals `data/calibration/` |
| `lighthouse` | Changes to `frontend/` or the data it shows; by hand | Lighthouse CI on the production build of the landing, median of 5 runs: performance ≥ 0.8 on mobile and ≥ 0.9 on desktop, accessibility ≥ 0.95, CLS ≤ 0.1, and on mobile LCP ≤ 2.5 s and TBT ≤ 200 ms |
| `ops` | Changes to `.github/`, `scripts/`, `loadtest/`, `render.yaml`, `Makefile` or `contracts/schemas/` | actionlint, shellcheck, ruff, a parse of `render.yaml`, and the tests of `loadtest/` and `scripts/` |
| `image` | Changes to `backend/` or `data/`; by hand | Builds the API image, starts it against Postgres 16 and checks `/healthz`. On `main` it pushes the image to GHCR and calls the Render deploy hook with that exact digest |
| `smoke` | After `image` succeeds on `main`; every 6 hours; by hand | Playwright in a fresh browser context against the live deployment: `/healthz`, the landing without console errors, `/console` opening directly |
| `uptime` | A 5-minute schedule, Dec 6 to Jan 9 (WIB); by hand | Pings `/healthz` and the landing. GitHub starts scheduled runs far less often, so each run is one sample of the uptime |

Vercel rebuilds the site on pushes to `main` that touch `frontend/`, `data/`, `eval/`, `loadtest/results/`, `contracts/schemas/` or `vercel.json`. The full pipeline is in [`.github/DEPLOY.md`](.github/DEPLOY.md).

## 🩹 What broke on the hosted instance

Three failures appeared only on the hosted instance. Each was reproduced before it was fixed, and each fix has a test.

### 1. The LLM answered with nothing

- **What happened.** The first live replay spent its 20 LLM calls and no extraction came back usable; the breaker opened four times.
- **Cause.** The free models that support structured outputs reason by default. `max_tokens` 512 went to reasoning: HTTP 200, `finish_reason` `length`, empty content.
- **Fix.** Requests carry `"reasoning": {"enabled": false}`; the answer is a short JSON object and needs none (`backend/crates/llm`).

### 2. The API restarted every few minutes

- **What happened.** After the next deploy the API restarted every few minutes.
- **Cause.** At 0.1 CPU the gate fell behind a dense replay and claimed full batches of 64 posts. One ONNX run over 64 long posts needed more than the instance's 512 MB, and the kernel killed the server. On restart the replay sent everything the downtime had skipped at once, so the next batch killed it again.
- **Fix.** The embedder runs ONNX on at most 16 texts at a time, whatever the batch size (`backend/crates/core`). A replay tick plays at most 2 s of wall time, so a restarted run continues from where it stopped (`backend/crates/server`). The instance runs one gate worker with batches of 16 (`render.yaml`).
- **Reproduced.** In a cgroup with the instance's limits: killed at 510 MB before the fix, a peak of 310 MB and no kill after it.

### 3. Extractions stalled for 51 seconds

- **What happened.** With the LLM on, a replay's extractions and map incidents stopped ten seconds in, for 51 seconds. Then 134 queued extractions came out within 15 seconds and decisions fell 8 seconds behind.
- **Cause.** A replay may make 20 LLM calls, and the limiter then let 15 start in a minute (now 20). Calls 16 to 19 waited for the next minute, each holding one of the four extraction workers, so every job behind them waited too, including those that needed no call.
- **Fix.** A worker stays with an extraction for one second. A call still waiting then goes on beside the worker, which takes the next job. A waiting call counts against the replay's 20, so an extraction beyond them is refused at once instead of joining the line. An extraction's lease is five minutes, so no other worker starts a waiting call a second time (`backend/crates/server`).
- **Measured.** On the hosted instance, on Hurricane Maria at 300×, against the same replay with the LLM off. Measured again on Dec 6 with the fix deployed, on the same replay: while calls 16 to 19 waited for the next minute, 121 other extractions came out, where before the fix none did. The longest pause between two extractions was 12.6 seconds, in a stretch of the event that has no posts for 82 minutes.

### Three weaknesses, closed the same way

Found while testing the hosted demo. Each fix has a test.

- **LLM answers lived only in memory.** Every wake-up of the free instance spent the daily quota on posts it had already answered. They are now kept in Postgres.
- **A replay faster than the gate ran ahead of it.** Decisions arrived later and later. A replay now waits while more than two gate batches are queued, and plays at the gate's pace.
- **A typed message stood in the queue behind the replay's posts.** On Hurricane Maria at 300×, three typed messages waited 4.0 to 5.1 seconds from arrival to decision. A typed message is now decided out of turn, and six more waited 0.3 to 1.1 seconds on the same replay.

## ⚠️ Limits

- **The guarantee needs similar data.** It holds for messages exchangeable with the calibration set. On new disasters it held for most events but not all (see the per-event table in `eval/results/README_TABLES.md`).
- **English only.** HumAID is English. Indonesian messages are processed but their accuracy is not evaluated.
- **The reading load is high at small α.** At α = 2% people read most messages; that is the price of the limit with this classifier.
- **One LLM run on a small sample.** The LLM-only baseline and LLM promotion ran once, with one model, on 500 messages. The accuracy of the extracted fields (needs, place, people) is not measured.
- **The drafts are checked, not graded.** The check proves that every quote, number, name and place of a draft stands in the reports it cites. It does not prove that a report is true, that the claims of a draft belong together (a number may come from another cited report) or that the team is the right one, and nobody has measured how often a dispatcher would approve. A draft that rules wrote says so.
- **No live channel.** Messages come from a replay, a list in the console or the webhook, which accepts any source. Nothing connects X, WhatsApp or SMS to it yet.
- **Not an emergency service.** A research demo, not connected to any agency. The HumAID licence (CC BY-NC-SA 4.0) makes it non-commercial.
- **Free hosting.** The hosted API runs on a free instance with 0.1 CPU that sleeps when idle (until January 10 it asks for its own health page every five minutes, which keeps it awake); the load test numbers above come from a larger machine. On it, a dense event at a high speed plays slower than the speed chosen, because the replay waits for the gate.

## 📁 Repository layout

```text
siaga/
├── backend/       Rust workspace: API server with SSE, core logic (embedding, classifier, certified gate), LLM and geocoding crates, CLI
├── frontend/      React single-page app: the landing page and the operations console
├── ml/            Python: training, calibration and evaluation
├── eval/          The pre-registration and the committed evaluation results
├── loadtest/      Load test scenarios, their runner and the committed results
├── contracts/     JSON Schemas, OpenAPI and AsyncAPI specs, fixtures and the data-file validator
├── data/          Committed models, calibration, replay corpora, parity scores and event statistics
├── infra/         Docker Compose for a local Postgres
├── scripts/       Repository scripts: CI checks, the live smoke test, the uptime check and the run recorder
├── .github/       Workflows, Lighthouse CI settings and DEPLOY.md
├── DESIGN.md      Design tokens and rules for both screens
├── CREDITS.md     Data, models, fonts, components and the licence of every dependency
├── Makefile       The commands above
├── render.yaml    Render Blueprint for the API
└── vercel.json    Vercel settings for the static site
```

The committed result files in `data/`, `eval/` and `loadtest/` each validate against `contracts/schema-map.json`. Design tokens and rules for both screens are in [DESIGN.md](DESIGN.md).

## 🙏 Credits and licence

- **Code.** [MIT License](LICENSE).
- **Data.** The files derived from the HumAID dataset (the tweet texts in `data/replay/`, `data/parity/`, `frontend/public/data/` and the result files built from them) stay under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), which allows non-commercial use only.
- **Third-party work.** HumAID, GeoNames and OpenStreetMap data; the `all-MiniLM-L6-v2` embedding model; Adaption, Gemini, Groq and free OpenRouter models; OpenFreeMap and OpenMapTiles for the map; Barlow Condensed, Public Sans and JetBrains Mono; components from Animate UI and Aceternity UI; Motion and Lenis.

Every source, licence and dependency is listed in [CREDITS.md](CREDITS.md).
