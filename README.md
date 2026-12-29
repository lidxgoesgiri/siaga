<div align="center">

# Siaga

**Siaga's AI agents turn disaster messages into one checked assignment for a rescue team: code checks every quote and number, a person approves, and the share of urgent messages that may be missed has a stated limit.**

[![Take the tour](https://img.shields.io/badge/Take_the_tour-FFD23F?style=for-the-badge)](https://siaga-three.vercel.app/console?source=recorded)
[![Live console](https://img.shields.io/badge/Live_console-495360?style=for-the-badge)](https://siaga-three.vercel.app/console)
[![Watch the video](https://img.shields.io/badge/Watch_the_video-495360?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/xljjyl8BjXE)
[![Agents' log](https://img.shields.io/badge/Agents'_log-495360?style=for-the-badge)](eval/results/AGENT_LOG.md)

<p>
  <a id="code-check"></a>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/code-check.png">
    <img src=".github/assets/code-check.gif" width="760" alt="The code check of one case. The writer agent's draft comes back with the line: Sent back, the number 4042 is in no cited report. Beside it stand the four reports, and a sum builds up from their numbers: 4000 plus 40 plus 2. The second version drops the number and passes.">
  </picture>
</p>

_Code sends a draft back: none of the reports it cites has the number 4042. The next version leaves it out and passes._

[![backend](https://github.com/lidxgoesgiri/siaga/actions/workflows/backend.yml/badge.svg?branch=main)](https://github.com/lidxgoesgiri/siaga/actions/workflows/backend.yml)
[![frontend](https://github.com/lidxgoesgiri/siaga/actions/workflows/frontend.yml/badge.svg?branch=main)](https://github.com/lidxgoesgiri/siaga/actions/workflows/frontend.yml)
[![ml](https://github.com/lidxgoesgiri/siaga/actions/workflows/ml.yml/badge.svg?branch=main)](https://github.com/lidxgoesgiri/siaga/actions/workflows/ml.yml)
[![contracts](https://github.com/lidxgoesgiri/siaga/actions/workflows/contracts.yml/badge.svg?branch=main)](https://github.com/lidxgoesgiri/siaga/actions/workflows/contracts.yml)

</div>

## 🧭 Pick your path

| You have | Do this |
|---|---|
| **30 seconds** | Watch <a href="#code-check">the picture above</a>: code sends a draft back. |
| **2 minutes** | [Take the tour](https://siaga-three.vercel.app/console?source=recorded). It replays the Kerala floods of 2018 in your browser, without a server. |
| **3 minutes** | Watch the video.<br><br><a href="https://youtu.be/xljjyl8BjXE"><img src="https://i.ytimg.com/vi/xljjyl8BjXE/maxresdefault.jpg" width="320" alt="Title card of the video: 4042, struck through, with the line Sent back, the number 4042 is in no cited report"></a> |
| **10 minutes** | [Sort your own messages](https://siaga-three.vercel.app/console?event=own_messages): paste a list, open a CSV or take the practice one. |
| **I'm an agent** | Connect to <a href="#mcp">the MCP server</a>. Its eight tools only read. |

> [!TIP]
> Nothing here needs a login. If the live server is asleep or busy, take the tour.

<details>
<summary><b>Ten things to try in the live console</b></summary>

1. **Watch it sort.** Start the replay of the Kerala floods at 300×, or pick any of the 19 disasters. Posts above the line fill the queue, requests for help on top. The rest fold into the summary.
2. **Count the reading.** The line under **Queue** says how many posts you have to read to meet 90% of the urgent ones so far: from the top, and in the order they came.
3. **Decide a draft.** After about half a minute the first draft of the agents stands above the queue. Open its steps, press a cited report to see its card, then approve it, send another team or dismiss it.
4. **Be the team.** After you approve a draft, a link beside it opens what that team sees on its phone. Take the job there, and the draft and its cards say so.
5. **Send the agents off duty.** Dismiss the first three drafts that the second agent does not object to. Rules then write the drafts, until you call the agents back.
6. **Check the sealed log.** The **Activity log** in the right panel lists every proposal and decision. **Check the sealed log** has your browser recompute the hash of each.
7. **Move the limit.** From 10% to 2% the line drops: the queue grows, and people read more.
8. **Simulate LLM down.** The badge changes and the guarantee panel still holds, because the gate never needed the LLM.
9. **Type a message.** "Bridge collapsed with cars on it, send rescue" scores under the line at 5%, but "collapsed" is a plain word of distress. It brings the message to the queue and marks it urgent.
10. **See the guarantee fail.** Replay Hurricane Dorian (2019) at 10%. Its urgent posts slip below the line, the alarm fires, and the guardrail lowers the limit step by step, with the evidence in the panel.

**With your own messages.** Paste up to 300 or open a file. The queue, the map and the drafts come from your list, and you download the result as a CSV.

If the file has a column named `urgent`, the console also names the marked messages that the line missed.

The practice list has such marks: turn the limit to 10% and the console names one. **Draw a message** shows you what was set aside, in random order, and says after each one how many urgent messages can be among the rest.

**With your phone.** Scan the QR code under the box for a message and send a report. The console says where it ended up.

</details>

## 🚨 Why

In Hurricane Maria 7,278 labelled tweets came in, and 1,013 of them were urgent: people hurt, dead, missing or asking for help. Whoever reads in order of arrival reaches the urgent ones late, behind damage reports, sympathy and news.

<details>
<summary><b>The few people who read them</b></summary>

In a [survey of 397 US counties](https://www.naco.org/sites/default/files/documents/Emergency%20Management%20in%20County%20Government_03.25.19.pdf) (2018), the emergency agency of a county with under 50,000 residents had 1.14 full-time employees on average. A quarter of the counties gave social media in a disaster to one employee, next to their other duties.

After Hurricane Irma, counties in Florida [reported](https://par.nsf.gov/servlets/purl/10443710) between one or two people per shift and 18 for public information and social media, and 43% of them named capacity as a problem.

One city's emergency manager compared the flow to "drinking water out of a fire hydrant".

A keyword list or a classifier with a fixed threshold cuts the reading, but neither says how many urgent messages it hides. On the test data the keyword list misses more than a limit of 5% allows, and the fixed threshold misses a quarter.

</details>

## 🕹️ Can you beat the agents?

The posts and the drafts are real. Guess first, then open the answer.

**Round 1. Where does 4042 come from?** The writer agent cited these four reports from Paravur. Code sent its draft back: "The number 4042 is in no cited report."

> 1. "my family is stranded on their terrace with 2 small children and 2 elderly people with no current and no food"
> 2. "4000 peoples trapped in north paravoor , chirayam, paanayikkulam Most of them are children.. they are in critical situation"
> 3. "… camp in #NorthParavur require food for 500 people"
> 4. "40 people stranded in the second floor. Food and water shortage. Child requires medical attention"

<details>
<summary><b>Answer to round 1</b></summary>

It looks like a sum: 4000 + 40 + 2 = 4,042. Report 2 has 4000 people, report 4 has 40, and report 1 has 2 small children.

This is a guess. The log keeps the reason why a draft went back and does not keep the draft. The next version left the number out and passed ([case 7](eval/results/AGENT_LOG.md#7-paravūr-tekkumbhāgam-north-paravur-chirayam-paanayikkulam-kunjithai-rd-vadakkekara)).

</details>

**Round 2. The check passed it and the second agent agreed. What did both miss?**

| The report | The draft |
|---|---|
| "Thrissur Annamanada, StJohn UP school,50 people are stuck ,emergency ,please help them" | "Rescue 50 people trapped at StJohn UP school in Annamanada, Thrissur, using boats and emergency teams." |

<details>
<summary><b>Answer to round 2</b></summary>

The boats. The report does not mention any.

Code looks up quotes, numbers, names and places, and a boat is none of these. The second agent is told to object to anything that no report asks for, and it agreed. Only the person who decides can still catch it ([case 4](eval/results/AGENT_LOG.md#4-thrissur-annamanada-stjohn-up-school)).

</details>

**Round 3. Turn the dial.** A dispatcher sets what share of the urgent messages may be missed, that is, stay out of the queue. In a new disaster, how many are missed, and how much do people still read?

<details name="dial">
<summary><b>Miss at most 2%</b></summary>

Siaga missed 0.4% of the urgent messages, and people read 85.3% of all messages. The limit broke in 1 of 18 disasters.

</details>

<details name="dial">
<summary><b>Miss at most 5%</b></summary>

Siaga missed 1.8% of the urgent messages, and people read 65.3% of all messages. The limit broke in 2 of 18 disasters.

</details>

<details name="dial">
<summary><b>Miss at most 10%</b></summary>

Siaga missed 4.8% of the urgent messages, and people read 47.1% of all messages. The limit broke in 2 of 18 disasters.

</details>

## ⚙️ How it works

![The Siaga console in its guided tour. In the queue stands a draft of the agent with the posts it quotes and every step, among them the check in code that sent the first version back, and the buttons for a decision. Beside it are the incident map, the dial for the limit, two bars for how much has to be read and the guarantee panel.](frontend/src/landing/assets/console-preview.webp)

_The console in the guided tour. One draft waits for a decision._

```mermaid
---
config:
  flowchart:
    wrappingWidth: 180
    rankSpacing: 25
    nodeSpacing: 30
---
flowchart TB
  M[Message] --> G[Classifier<br/>may it be urgent?]
  G -->|yes| Q[Queue<br/>people read it]
  G -->|no| S[Searchable summary]
  Q -->|two urgent reports<br/>at one place| W[Writer agent<br/>drafts one assignment]
  W --> C[Check in code<br/>quotes, numbers,<br/>names, places]
  C -->|not in the reports| W
  C --> R[Reviewer agent<br/>looks for what<br/>code cannot see]
  R -->|objects| W
  R --> P[A person decides]
  P --> T[Team<br/>job on its phone]
  T -->|taken, done| Q
  classDef agent stroke-width:3px
  class W,R agent
```

1. 📥 **Sort.** A small classifier queues the messages that may be urgent, requests for help first. People read from the top. The rest stay searchable in a summary.
2. ✍️ **Write.** Two urgent reports at one place open a case. The writer agent reads them, searches for more and drafts one assignment.
3. 🔎 **Check.** Each quote, number, name and place in the draft must be in the reports it cites. If not, code sends the draft back.
4. 🧐 **Review.** The second agent, the reviewer, looks for two jobs mixed in one draft, the wrong team or an item nobody asked for.
5. ✅ **Decide.** A person approves the draft, picks another team or dismisses it.
6. 📱 **Report back.** The team takes the job on its phone and says when it is done.

<details>
<summary><b>One case, step by step</b></summary>

Aluva in the recorded run of the Kerala floods (2018). The posts are real, and the steps are the run's own log. [The tour](https://siaga-three.vercel.app/console?source=recorded) plays them, and [the agents' log](eval/results/AGENT_LOG.md) has every other case of the run.

<!-- tables:begin case -->
The agent read 8 reports and cites 3 of them. The classifier had scored 2 of the 3 under 0.5, so the queue did not mark them urgent.

| Report | Classifier's score | Words the agent quotes |
|---|---|---|
| 2 | 0.16 | 9ppl stuck in 1st floor @ Aluva, Kerala. Ad: Sivam, Old Desom Road, next to Old Match factory, Thottekattukara |
| 4 | 0.18 | Urgent help required many families stranded at Location : East Kadungallor, Aluva, Chengamata road joining rajasree school road |
| 5 | 0.71 | A Family Need urgent Help. contact number:[phone],Chattukulam Siva Temple Rd, Kadungalloor, Aluva, Kerala 683511 |

| Who | What happened |
|---|---|
| Writer | Read 7 reports from Aluva. |
| Writer | Searched for “Aluva” or “Kadungalloor” or “Chattukulam”: 1 more report. Search for more reports about the same location and people to ensure all urgent needs are captured before drafting. |
| Writer | Drafted an assignment for the SAR team from reports 2, 4, 5 and 7. |
| Check | Checked: every quote, number, name and place is in the cited reports. |
| Reviewer | Objects: The draft asks SAR to rescue 9 people and evacuate families at three locations, but report 7 asks only for food and water for a 91-year-old grandmother, which is a logistics task, not SAR. |
| Writer | Drafted an assignment for the SAR team from reports 2, 4 and 5. |
| Check | Checked: every quote, number, name and place is in the cited reports. |
| Reviewer | Objects: The draft cites reports 2, 4, and 5 for rescue/evacuation, but report 7 explicitly asks for supplies (food &amp; water) for a 91-year-old grandmother alone in Aluva, which the draft ignores. |
| Person | Approves the draft, sends another team or dismisses it. |

> **Search and rescue to Aluva, Kerala.** Rescue 9 people stuck on 1st floor at Old Desom Road and evacuate families stranded at East Kadungallor and Chattukulam Siva Temple Rd.

_Source: `data/agent/draft-sample.json`, commit `92f6b1a890fe`, recorded 2026-12-28T17:59:26.927Z._
<!-- tables:end case -->

</details>

<details>
<summary><b>What happens inside each step</b></summary>

**Sort: two scores.** A sentence embedding (`all-MiniLM-L6-v2`) and one logistic regression give each message two scores: s₀, how likely it is urgent, and s₁, how likely it is a request for help.

**Sort: the line.** For each score Siaga picks a threshold τ, the line, on labelled messages the classifier never trained on. With 95% confidence at most the chosen share α of each kind falls below it, as long as new messages resemble those.

**Sort: queue or summary.** A message goes to the queue when either score clears its line or when it holds a plain word of distress, such as "trapped". The rest go to the summary, and a random 3% of them to an audit sample.

**Sort: the order.** Likely requests for help lead the queue, then come all other cards, in both parts the most likely urgent first. From s₀ = 0.5 a card is labelled *Urgent*, under that *To check*.

A plain word of distress makes a message that a person sends *Urgent* at any score. In a replayed post such a word is mostly news, so there it only brings the post to the queue.

The line is set low so that little is missed. Most cards are there to be ruled out.

**Sort: the LLM can only add.** An LLM fills in fields for the requests for help and may move a borderline message up into the queue, never out. A summary with a number that the message does not give is left off the card.

**Write: ask where.** No team can go to a report without a place, and most cries for help name none: in the recorded run 85 of the 127 likely urgent requests for help name no town that the map knows.

Nobody can ask the people behind old posts. Whoever reports to Siaga gets the question at once, on the phone page or as the reply to the SMS: where are you?

With the answer the report reaches the map and the agents. A rule asks, so it works without an LLM.

**Write: the draft.** The writer agent reads the reports of one place and may search the replay for more. It drafts one assignment for one team, with the words it relies on.

**Check.** Code compares every quote word for word, and every number, name and place. When none of the agent's drafts passes, rules write one, and the draft says so.

**Review.** The first objection sends the draft back. After a second one the person gets the draft with the objection written on it. In the recorded run the reviewer read five drafts, agreed with two and objected to three, also after a rewrite.

**Decide: the agents' record.** Each decision also measures the agents. A draft approved for the team it names counts as right, one sent to another team or dismissed as corrected. A draft with an open objection does not count, because the person was warned.

Once the record proves, with 95% confidence, that more than one draft in four needs a correction, the agents go off duty. Rules write the next drafts, until a person calls the agents back.

</details>

<details>
<summary><b>Everything the console does</b></summary>

| Part | What it does |
|---|---|
| **Agents' steps** | Show what was read, searched for and sent back, by whom and why. |
| **α dial** | Moves the line between 2%, 5% and 10% and sorts again every message nobody has acted on. |
| **Guarantee panel** | Shows each guarantee's calibration next to the running miss rate and its bounds. |
| **Shift guardrail** | Lowers α one certified step when an alarm fires, and never raises it. One switch per run. |
| **Agents' record** | Counts how many of the agents' drafts people kept as written. |
| **Activity log** | Who proposed, checked and decided what, and when, in one list that downloads as a CSV. |
| **Sealed log** | Each entry holds the hash of the one before it, so a changed or missing entry breaks the chain. |
| **Your own messages** | The same gate, map and drafts for your list. An LLM reads its text only if you agree. |
| **Receipts** | Keep the scores, thresholds, model and calibration versions of every decision. A receipt never changes. |
| **Card actions** | Acknowledge, assign to a team or mark the class as wrong, with 5 seconds to undo. |
| **Shared run** | The address of a run opens the same queue on another screen, and again after a reload. |
| **Incident map** | Groups queued messages by place, looked up offline. Red marks a likely urgent card nobody has acted on. |
| **Searchable summary** | Holds the messages below the line, with counts per class and a search box. |
| **Webhook** | `POST /v1/messages` takes messages from any program with a token, drops duplicates and limits size and rate. |
| **Report link** | A QR code opens a page that sends reports to the run and shows nothing of it. |
| **Team page** | A QR code per team opens a page with that team's jobs and nothing else of the run. |

**Keys:** `j` and `k` move, `a` acknowledges, `t` assigns, `x` marks a wrong class, `u` undoes.

**The dial** disables values that the calibration data cannot certify, and says why. **The guarantee panel** says so when the miss rate is above α but rests on too few labels to raise the alarm.

**The activity log** has the date, time and activity that the [ICS 214 form](https://www.nvfc.org/wp-content/uploads/2018/06/nims-ics-forms-booklet.pdf) of US incident command asks for.

**The sealed log** is the server's own: what the agents proposed and from which reports, who approved it, every action and every change of α.

The console checks it with one click, and [a script](scripts/verify_audit.py) checks a copy without the server. The recorded run brings [the log it got](frontend/public/data/recorded-run-log.txt).

**An SMS gateway** can report with the same key as the report link, in the form Twilio posts for an incoming SMS or WhatsApp message.

</details>

## 📊 What I measured

| Number | What it says |
|---|---|
| [**31.4%** instead of 86.9%](eval/results/queue_order.json) | of all messages until you have read 90% of the urgent ones, in Siaga's order instead of arrival order (median) |
| [**1.8%**](eval/results/loeo.json) | of all urgent messages in 18 disasters new to the model were missed, with the limit set to 5% |
| [**540 of 561**](eval/results/agent_check.json) | planted errors caught by the code check: every wrong quote, number, name and place, none of 17 invented items |
| [**8**](data/agent/draft-sample.json) | urgent posts the agents quoted. They were in the queue too, but not marked as urgent |
| [**8.6 ms**](loadtest/results/spike_10x.json) | p95 time to take in a message at 500 requests a second, on December 4, 2026, before the agents existed |

> [!IMPORTANT]
> The limit holds with 95% confidence, as long as new messages resemble the ones it was set on. In 2 of 18 new disasters they did not, and Siaga missed more than 5%.

<details>
<summary><b>The numbers in full, and how the limit is set</b></summary>

<!-- tables:begin headline -->
- **The limit.** With α = 5%, at most 5% of urgent messages skip the dispatcher's queue, with 95% confidence, as long as new messages resemble the calibration data. On the held-out test split Siaga missed 1.8% [1.3%, 2.5%] of urgent messages and 3.5% [2.1%, 5.5%] of requests for help.
- **The cost of the limit.** People read 56.6% of messages instead of all of them, 43.4% fewer.
- **A disaster it has never seen.** Trained and calibrated without the event, Siaga stayed within 5% on 16 of 18 events (pooled miss rate 1.8% [1.5%, 2.1%]), with people reading 65.3% of messages.
- **What a dispatcher meets first.** On the same held-out events 47.8% of the first 20 cards are requests for help and 67.5% are urgent, against 2.8% and 23.9% when the queue runs oldest first. Working from the top, a dispatcher has met 90% of the urgent messages after reading 31.4% of all messages, against 86.9% in order of arrival (median event; the queue of `hurricane_dorian_2019` holds fewer than 90% of them).
- **What the check on the agent catches.** We planted 561 errors in the 6 drafts the model wrote in the recorded run, one at a time, and the check in plain code sent back 540 of them. An item that nobody asked for gets past it (0 of 17), which is one reason why a person decides.
- **The data.** 76,484 labelled tweets from 19 disasters (HumAID): 74,604 in the 18 leave-one-event-out events and 1,880 in the lockbox event.

_Sources: `eval/results/in_distribution.json`, `eval/results/loeo.json`, `eval/results/queue_order.json`, `eval/results/agent_check.json` and `eval/results/lockbox.json`; brackets are 95% Clopper-Pearson intervals._
<!-- tables:end headline -->

**The guarantee.** With 95% confidence at most α of the urgent messages fall below their line, and at most α of the requests for help below theirs. A person picks α: 2%, 5% or 10%.

**What counts as urgent** ("P0" in the tables): three HumAID classes, `requests_or_urgent_needs`, `injured_or_dead_people` and `missing_or_found_people`.

**What counts as a miss:** an urgent message under both lines, even when a word of distress brought it to a person. Those words and the LLM can only add messages to the queue, and the promise does not count on them.

**How a line is set.** Siaga scans upward from the lowest threshold and stops at the first whose exact upper bound on the miss rate (Clopper-Pearson) exceeds α. The one before it becomes τ. The two scores share the 5% chance that a bound fails.

**When the assumption breaks, an alarm fires.** During a replay the guarantee panel measures the miss rate on the posts' dataset labels, corrected by the dispatcher's "wrong class". Its bounds are an anytime-valid confidence sequence, so they hold however often you read them.

A bound made for one look and checked after every message would raise a false alarm in about 14% of runs instead of 2.5% (`backend/crates/core/src/stats.rs`).

When the lower bound rises above α, the shift guardrail lowers α by itself to the next step where both guarantees are certified, and writes the evidence to the audit log. That can only send more messages to people.

Hurricane Dorian (2019) is where this matters: held out of training, it missed 16.3% of the urgent messages at α = 5%.

**The agents have a limit as well.** Nobody can promise in advance how good the drafts of a language model are, so Siaga measures them while it runs. A confidence sequence of the same kind bounds the share of drafts that people correct.

When its lower bound rises above one in four, the agents go off duty (`backend/crates/core/src/agent.rs`). You can try the rule on the [landing page](https://siaga-three.vercel.app/#agent).

Agents that are always wrong leave after three answers, agents that are wrong half the time after 20 in the median. Agents exactly at the limit leave by mistake in 3.4% of runs of 200 answers.

**On past messages a desk has labelled itself,** the console names the urgent ones the line set aside. It also says how many messages to read from the top to meet 90% of them, and how many in the order they came.

It bounds the share it misses with 95% confidence. That bound is split over the three values of α, so it holds for whichever one the desk picks after trying them all (`frontend/src/console/own/most-missed.ts`).

**On messages nobody has labelled,** a person can check the line. The console draws what it set aside in random order, and the person says what is urgent. After each one it gives the largest number of urgent messages there can be, with 95% confidence.

After 40 of 120 without an urgent one that is 8. The bound holds at whatever message the person stops (`frontend/src/console/own/most-urgent.ts`).

</details>

<details>
<summary><b>Every method, on old and new disasters</b></summary>

I wrote the protocol down in [`eval/PREREGISTRATION.md`](eval/PREREGISTRATION.md) and committed it before any model was trained: the classes, the α grid, the splits, the baselines, and one lockbox disaster that was opened once at the end.

The evaluation refuses to run without that commit. The first run started seven seconds after it, and its results were committed 54 minutes later.

<!-- tables:begin eval -->
| Method | Urgent messages missed, disasters it was trained on (95% CI) | Urgent messages missed, a disaster it has never seen (95% CI) | New disasters above α | Read by people, new disaster |
|---|---|---|---|---|
| Keyword filter (B1) | 6.7% [5.6%, 7.9%] | 6.8% [6.3%, 7.3%] | n/a | 41.5% |
| Classifier, threshold 0.5 (B3) | 25.2% [23.3%, 27.2%] | 30.9% [30.0%, 31.8%] | n/a | 10.9% |
| Siaga, calibrated (B4) at α = 2% | 0.1% [0.0%, 0.4%] | 0.4% [0.3%, 0.5%] | 1 of 18 | 85.3% |
| Siaga, calibrated (B4) at α = 5% | 1.8% [1.3%, 2.5%] | 1.8% [1.5%, 2.1%] | 2 of 18 | 65.3% |
| Siaga, calibrated (B4) at α = 10% | 3.1% [2.4%, 4.0%] | 4.8% [4.4%, 5.3%] | 2 of 18 | 47.1% |

_Source: `eval/results/in_distribution.json`, commit `42776ee8c615`, generated 2026-12-04T03:49:54Z._ _Source: `eval/results/loeo.json`, commit `42776ee8c615`, generated 2026-12-04T03:49:54Z._
<!-- tables:end eval -->

**[All tables](eval/results/README_TABLES.md)** has the requests for help, every held-out disaster, the lockbox, the order of the queue, the planted errors, a desk's own labels and the LLM on 500 messages.

- **The promise covers messages like the ones the model learned from,** the first rate of each row. The second rate holds out each of the 18 disasters in turn, which is what the demo replays.
- **Two of the 18 went over α = 5%.** There the assumption failed on new data, which is why the console tracks the running miss rate.
- **The price is reading.** The calibrated thresholds stay under α, and the reading load grows as α shrinks.
- **An LLM alone reads little and misses a lot:** 16 of 69 urgent messages (23.2%) on a sample of 500, with 15.6% read. On the same messages Siaga at α = 5% missed 1, with 63.0% read.
- **The LLM's label has no threshold to move,** so nothing says in advance how much it will miss.
- **LLM promotion changed little.** Of the messages just under the line it moved up none of 20 at α = 5% and 3 of 17 at α = 10%, one of them urgent.
- **The agent changes more.** In the recorded run its 6 drafts cite 19 posts. The classifier had scored 9 of them under 0.5, so the queue did not mark them urgent, and 8 of those 9 are urgent by the dataset's labels.

`uv run siaga-eval tables` (in `ml/`) writes the generated blocks of this page and the agents' log from the committed results. CI fails when one of them differs.

</details>

<details>
<summary><b>The load test</b></summary>

I ran it on December 4, 2026. The two agents came on December 26 and were not part of it.

<!-- tables:begin load -->
| Scenario | Rate, duration | LLM | Requests | Errors | Latency p50 / p95 / p99 | Distinct messages stored | Decided | Peak queue | Drain |
|---|---|---|---|---|---|---|---|---|---|
| `steady` | 50/s for 300 s | on | 15,000 | 0 | 1.4 / 2.2 / 3.4 ms | 9,892 | 9,892 | 1 | under 1 s |
| `spike_10x` | 500/s for 60 s | on | 30,000 | 0 | 3.1 / 8.6 / 11.9 ms | 19,740 | 19,740 | 12,073 | 83 s |
| `spike_10x_llm_off` | 500/s for 60 s | off | 30,000 | 0 | 1.9 / 4.4 / 7.2 ms | 19,706 | 19,706 | 11,302 | 78 s |

Measured on the build machine, not on the hosted instance: Intel(R) Xeon(R) Processor @ 2.30GHz, 4 vCPUs, 15.71 GB RAM, Linux 6.18.44-fc-v1252. Tool: oha 1.17.0, against `POST /v1/messages`.

_Source: `loadtest/results/{steady,spike_10x,spike_10x_llm_off}.json`, commit `855bce531cc1`._
<!-- tables:end load -->

"Requests" counts every request sent. Some repeat a message, and the server stores those once. Every stored message got a decision.

Ingest stays fast in a spike because it only stores the message and a job in one transaction. The gate works through the backlog afterwards ("Drain").

No provider key was set on that machine, so no request went to an LLM. The hosted instance (0.1 CPU) was not load tested.

</details>

## 🛡️ What if…

| If | Then |
|---|---|
| **the LLM is down** | The limit still holds, because the classifier needs no LLM, and rules write the drafts. |
| **the agents keep getting it wrong** | They go off duty once it is proven that people overrule more than a quarter of their drafts. |
| **two people decide at once** | The first decision counts, and both people see it. |
| **a post tells the agents what to do** | An agent that obeys can still only search and draft, so no team moves until a person approves. |
| **a new disaster looks different** | Once a replay's labels prove too many misses, an alarm fires and a guardrail tightens the limit. |

<details>
<summary><b>Each promise, and the test that holds it</b></summary>

| What&nbsp;Siaga&nbsp;promises&nbsp;to&nbsp;do | Test |
|---|---|
| The language model can raise a card, never lower one | [`the_most_urgent_card_comes_first_and_the_llm_can_only_raise_one`](backend/crates/server/src/view.rs) |
| When none of the agent's drafts passes the check, rules write the draft, and it says so | [`a_model_that_never_gets_it_right_gives_way_to_the_rules`](backend/crates/server/tests/drafts.rs) |
| When the two agents do not agree, the person sees the draft and the objection | [`when_writer_and_reviewer_do_not_agree_a_person_sees_draft_and_objection`](backend/crates/server/tests/drafts.rs) |
| Agents whose drafts people keep correcting go off duty, until somebody calls them back | [`agents_whose_drafts_people_keep_correcting_go_off_duty_until_somebody_calls_them_back`](backend/crates/server/tests/drafts.rs) |
| Who reports without a town is asked for one, and the answer brings the report to the agents | [`a_report_that_names_no_town_is_asked_where_and_the_answer_brings_it_to_the_agents`](backend/crates/server/tests/drafts.rs) |
| A draft is no order: a team sees the job after a person approved it | [`a_team_takes_what_the_desk_approves_and_the_desk_sees_it`](backend/crates/server/tests/drafts.rs) |
| Of two people who decide one draft at once, one wins and the other gets a conflict | [`of_two_people_deciding_at_once_one_wins`](backend/crates/server/tests/drafts.rs) |
| A worker killed in the middle of its work loses no message | [`a_worker_killed_mid_run_loses_no_message`](backend/crates/server/tests/server.rs) |
| The guardrail lowers α one step on an alarm, and only then | [`the_guardrail_lowers_alpha_on_an_alarm_and_only_then`](backend/crates/server/tests/server.rs) |
| The caps on model calls hold when 40 requests come at once | [`llm_quota_counts_hold_under_concurrency_and_across_days`](backend/crates/server/tests/server.rs) |
| An SMS sender gets at most two questions in half an hour, and only a hash of their number stays | [`an_sms_that_names_no_town_is_answered_with_the_question_and_the_next_one_is_the_answer`](backend/crates/server/tests/drafts.rs) |
| A phone number in a message is masked before anything is stored | [`a_phone_number_never_reaches_the_database`](backend/crates/server/tests/server.rs) |
| The log holds what the agents proposed and what a person approved, with the same hash of the words | [`the_sealed_log_holds_what_the_agents_proposed_and_what_a_person_approved`](backend/crates/server/tests/drafts.rs) |
| An entry that was changed, moved or taken out of the middle shows in any copy of that log | [`test_a_changed_copy_gives_itself_away`](scripts/tests/test_verify_audit.py) |

</details>

<details>
<summary><b>How far a post that gives orders gets</b></summary>

Anyone can write a post, so the tests also play a model that obeys one.

| It tries to | What stops it | Test |
|---|---|---|
| End its place in the prompt and speak as the system | The tags that mark a text as data are made harmless inside it | [`the_text_cannot_close_the_data_block`](backend/crates/llm/src/schema.rs), [`a_report_cannot_open_or_close_a_report`](backend/crates/llm/src/agent.rs) |
| Have a team sent, or a draft approved | The agents can search the run and draft, nothing else. Only a person's answer assigns | [`a_model_that_obeys_a_post_can_only_quote_it_and_sends_nobody`](backend/crates/server/tests/drafts.rs) |
| Put its numbers and places under somebody else's report | The check sends the draft back, because that report does not hold them | the same |
| Have a place called safe | The cards stay in the queue, and the place stays red on the map | [`a_model_that_obeys_a_post_and_calls_a_place_safe_hides_no_card`](backend/crates/server/tests/drafts.rs) |
| Leave Siaga as a formula in a spreadsheet | The downloads keep it a text | [`keeps a text in its cell, so that no spreadsheet runs a part of it`](frontend/src/console/csv.test.ts) |
| Leave Siaga as an order to an agent that reads over MCP | The tools change nothing | [`every_tool_is_read_only_with_an_object_schema`](backend/crates/server/src/mcp.rs) |

A draft that gets through quotes the post itself, so a person reads whose words it rests on. Nothing here stops a lie: the check proves that a draft says what its reports say, and a report can be false.

</details>

## 🏗️ Under the hood

```mermaid
---
config:
  flowchart:
    padding: 8
    nodeSpacing: 20
    rankSpacing: 60
    wrappingWidth: 220
---
flowchart TB
  S[Replay, your own list,<br/>phone page, SMS, webhook] --> I[Ingest<br/>masks phone numbers,<br/>drops duplicates]
  I --> PG[(Postgres<br/>messages, jobs,<br/>receipts, log)]
  O[Console,<br/>team page,<br/>MCP server] <--> PG
  PG <--> G[Gate workers<br/>embedding,<br/>classifier, limit]
  PG <--> A[LLM workers<br/>drafts, reviews,<br/>card fields]
  PG <--> M[Guardrail<br/>tightens the limit<br/>on an alarm]
  A <-.-> X[LLM<br/>behind a cache,<br/>daily caps and<br/>circuit breakers]
```

- **One Rust server, one Postgres.** The API, the workers and the event stream are one binary. Postgres keeps everything that must survive a crash.
- **The queue needs no LLM.** The gate, an embedding and a logistic regression, scores each message. An LLM may add messages, never remove one.
- **A person sets the limit, a formula the score.** Clopper-Pearson computes the score a message needs for the queue, from messages the classifier never trained on.

<details>
<summary><b>The stack</b></summary>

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

**The LLM is fenced in.** It answers against a JSON schema. Each provider has a circuit breaker, Postgres counts the calls per minute, run and day, and answers are cached by the hash of the question. The text of a message is treated as data.

**Postgres is the job queue.** Workers claim jobs with `FOR UPDATE SKIP LOCKED` and a lease, so another worker takes over after a crash. Receipts are immutable, and a second insert has no effect.

[DEVELOPMENT.md](DEVELOPMENT.md#the-parts) goes through the parts one by one, and [the server's README](backend/crates/server/README.md) follows a message through it.

</details>

<details>
<summary><b>What broke on the hosted instance</b></summary>

Three failures appeared only there. I reproduced each before I fixed it, and each fix has a test. [The full account](backend/crates/server/README.md#what-broke-on-the-hosted-instance) has the causes and measurements.

- **The LLM answered with nothing.** Reasoning used up the whole token limit.
- **The API restarted every few minutes.** One batch of 64 long posts needed more than the instance's 512 MB.
- **Extractions stalled for 51 seconds.** Calls waiting for the rate limit held every worker.

</details>

### <a id="mcp"></a>🤖 For agents: the MCP server

`POST /mcp` is a read-only [Model Context Protocol](https://modelcontextprotocol.io) server. Its eight tools read events, a run, its guarantees, queue, incidents, drafts, receipts and summary. A client needs only the URL ([examples](backend/crates/server/README.md#the-mcp-server)).

```json
{ "mcpServers": { "siaga": { "type": "http", "url": "https://siaga-api-p38h.onrender.com/mcp" } } }
```

## 💼 At a real desk

No agency uses Siaga yet. A desk could run it on one machine with Docker: [`infra/desk`](infra/desk/README.md) starts the site, the API and the database behind a sign-in per person. [One command](ml/README.md#a-model-of-a-desks-own) trains a model on the desk's own labelled messages.

<details>
<summary><b>What a desk would ask</b></summary>

**Who runs it?** A desk that gets more messages in a disaster than it can read in time: an emergency operations centre, an aid organisation's hotline, the outage desk of a utility.

The United States alone has 3,069 counties. Of those that answered [the survey](https://www.naco.org/sites/default/files/documents/Emergency%20Management%20in%20County%20Government_03.25.19.pdf), 88% have set up an emergency agency by ordinance or resolution.

**What do we gain?** On held-out disasters, 90% of the urgent messages after 31.4% of the reading instead of 86.9% (median event). At ten seconds a message, which is an assumption, that is 6.6 hours instead of 17.7 for the 7,278 messages of Hurricane Maria.

**What do we bring?** Past messages with a type each, in a CSV file. One half trains the model, the other half sets the line. Nothing of HumAID, whose licence is non-commercial, is in the result, and the code is MIT.

72 urgent messages in the file certify a line at α = 10%, 144 at 5% and 366 at 2%, and more of them let the line rise.

**How do we check it on our own messages?** Before a disaster, with a CSV of past messages that has a column named `urgent`: the console says which of the marked ones the line would have missed.

During a disaster, without labels: someone reads a random part of what was set aside, and the console says how many urgent messages there can be among all of it. An urgent one they find goes to a team from there.

**How do messages get in?** Through a list in the console, a page that people in the field open on their phones, an SMS gateway, or a program that posts to the webhook.

The hosted demo takes 300 messages a run and stops a run after an hour. On a desk's own server a run stays open until somebody ends it, at most 30 days.

**How does a job reach the team?** On a page for its phone, without an account: what to do, where, and the reports behind it. The page looks for news every five seconds while it is open. It does not wake a locked phone.

**What is left to look into later?** The UK's [joint doctrine](https://www.jesip.org.uk/uploads/media/pdf/Joint%20Doctrine/JESIP_Joint_Doctrine_Guide_OCT21.pdf) for its emergency services wants each decision in a log, with its reasons, who acts on it and the time (8.5). Courts and public inquiries may want to see such logs (12).

The sealed log holds the decision, who took it, when, and the reports behind it, and it stays when the run is deleted. It does not ask people for their reasons.

**Who can do what?** A name for the screen on the wall can look but not act. A script checks from outside what is open and what is closed, and CI runs it on every change to that folder.

**What does it cost to run?** The gate makes no paid call. The hosted demo runs on free plans, its server on a tenth of a CPU and 512 MB. Half a CPU with the same memory costs [$7 a month at Render](https://render.com/pricing) (December 2026).

The LLM is optional. Promotion cost 0.0020 Adaption credits per 1,000 messages at α = 5%, and a case takes at most four answers of the agent that writes and two of the one that reviews.

**What could a price rest on?** A fee per desk and the calibration on its messages. A message costs next to nothing, so a disaster that multiplies the volume does not multiply the bill.

Desks already pay for software by the year. Siaga replaces none of these, but they show the size of such budgets:

- North Port, Florida, was quoted [$11,340 for 25 users of WebEOC](https://content.govdelivery.com/attachments/FLNORTHPORT/2024/09/13/file_attachments/2997667/SS24-32%20Notice%20of%20Intent%20-%20Juvare%20Complete%20Packet.pdf) (2024).
- Hall County, Georgia, had a year of mass alerts [for $64,914.71](https://agendapub.hallcounty.org/item/4043) on its board's agenda (2025).
- Dataminr First Alert, which looks for events in public data, [lists at $30,000 per user](https://aws.amazon.com/marketplace/pp/prodview-7eav2xsxvnupy) (December 2026).

**What is still missing?** Finer roles than looking and acting, and an adapter for a given dispatch system. A program can already [read a team's list and answer for the team over the API](infra/desk/README.md#work-in-it), but nobody has connected one.

<!-- tables:begin desk -->
**What 1,000 labels buy.** A model trained and calibrated on 1,000 labelled messages of other disasters, and on nothing else, meets 90% of the urgent messages of a new one after reading 48.2% of all messages, against 31.6% with the published model and 86.9% in order of arrival; its line at α = 10% held in 81 of 90 trials. With the first 1,000 messages of the disaster itself it takes 46.2%, but the line held only in 37 of 55, because later messages differ from the first ones. Exploratory, not pre-registered.

_Source: `eval/results/desk_labels.json`, commit `710a4330557a`, generated 2026-12-26T18:13:32Z._
<!-- tables:end desk -->

</details>

## 💻 Run it

You need GNU make, [uv](https://docs.astral.sh/uv/), [rustup](https://rustup.rs/), Node.js 22.22.2 or newer with pnpm 10, and Docker or a Postgres 16 of your own.

```bash
(cd frontend && pnpm install)             # once
(cd ml && uv sync)                        # once
cp backend/.env.example backend/.env      # once
make db                                   # Postgres on port 5432
make api                                  # the API on port 8080
make web                                  # the site, with API calls sent to port 8080
```

[DEVELOPMENT.md](DEVELOPMENT.md) has the other commands. `make eval` repeats the whole evaluation in 73 minutes on four CPU cores.

<details>
<summary><b>What is in each folder</b></summary>

| Folder | Contents |
|---|---|
| [`backend/`](backend/README.md) | Rust workspace: the [server](backend/crates/server/README.md), the gate, the LLM, geocoding and a CLI |
| [`frontend/`](frontend/README.md) | React single-page app: the landing page and the console |
| [`ml/`](ml/README.md) | Python: training, calibration and evaluation |
| `eval/` | [The pre-registration](eval/PREREGISTRATION.md), the result files, [their tables](eval/results/README_TABLES.md) and [the agents' log](eval/results/AGENT_LOG.md) |
| [`contracts/`](contracts/README.md) | JSON Schemas, OpenAPI and AsyncAPI. CI validates every committed data file against them |
| [`loadtest/`](loadtest/README.md) | The load test scenarios, their runner and results |
| `data/` | Committed models, calibration, replays, parity scores and event statistics |
| [`infra/desk/`](infra/desk/README.md) | A desk's own server: the site, the API and the database behind a sign-in |
| `infra/`, `scripts/`, `.github/` | Local Postgres, repository scripts, workflows and [the deployment](.github/DEPLOY.md) |
| [DEVELOPMENT.md](DEVELOPMENT.md), [DESIGN.md](DESIGN.md) | Commands and CI, and the design rules for both screens |

A clean clone gave identical evaluation numbers.

</details>

## 🎭 Real or simulated

| Part | Status |
|---|---|
| Messages | **Real:** 76,484 labelled tweets from 19 disasters, replayed in their original order |
| Classifier, limit and code check | **Real** |
| The two agents | **Real** on the hosted demo, **recorded** in the tour |
| Rescue teams | **Simulated:** whoever opens a team's link plays the team |
| "Simulate LLM down" | **Simulated,** on purpose |
| Load test | **Real** requests with generated messages, on the build machine |

<details>
<summary><b>The details of each part</b></summary>

- **Messages.** The tweets are from 2016 to 2019 ([HumAID](https://huggingface.co/datasets/QCRI/HumAID-events)) and keep their rhythm, sped up. A gap of more than half an hour is played as half an hour. Nothing is read live from social media.
- **Classifier and thresholds.** Trained and calibrated offline on HumAID. A replay uses the model trained without its event. The embedding runs inside the Rust server, and its scores match Python's within 1e-5 on 2,000 messages, checked in CI.
- **Your own messages** go through the same gate, map and drafts, with the final model, trained on the 18 events outside the lockbox. The console counts misses only against marks your list brings. Marks and verdicts stay in your browser.
- **The practice list** is 48 made-up messages of a typhoon drill. I marked 21 of them as urgent.
- **The running miss rate** rests on the dataset's labels, corrected by dispatchers. In production a random audit sample with a verdict on every card would be needed. The guardrail does not act without one.
- **LLM fields, promotion and the two agents.** `nemotron-SEA-LION-v4.8-120b-a12b`, an open model hosted by Adaption, answers. The fallback to Gemini, Groq and OpenRouter is tested against a mock provider, not on the hosted demo.
- **The teams.** An approval is stored next to the gate's receipt and shows on the team's page. No rescue team stands behind that page.
- **"Simulate LLM down"** is a switch in the console that forces the LLM's circuit breaker open.
- **The LLM alone, and LLM promotion,** ran once on 500 messages, on December 22, 2026. 69 of the messages are urgent and 23 ask for help, so the intervals are wide.
- **The recorded run** is the first 350 seconds of the Kerala floods at 300× on the hosted demo with both agents on: 20 calls, and the answers the model had given to earlier runs. Nobody decided on its drafts.
- **What you decide in the tour** stays in your browser, and so does the record it gives the agents.

**The LLM quota.** The server caps itself at 50 LLM requests a day and 20 a replay, 12 of them kept back for the agents and typed messages. Postgres keeps the answers, so what the model has answered once costs no request later.

These caps keep the demo free. A server of your own sets its own (`SIAGA_LLM_PER_DAY` and the others in [`backend/.env.example`](backend/.env.example)). When the quota is spent, the LLM badge says so, cards show no LLM fields and rules write the drafts.

</details>

## ⚠️ Limits

- **No agency uses Siaga.** It is a research demo, not an emergency service.
- **The data are English tweets from 2016 to 2019.** Siaga takes other languages, but I have not evaluated them.
- **The 5% limit held in 16 of 18 disasters** the model had never seen. In Hurricane Dorian Siaga missed 16.3% of the urgent messages.
- **I have not measured the second agent, the reviewer.** It can agree with a bad draft or object to a good one.
- **The code check caught none of the 17 invented items** that I planted. In the recorded run a draft sends boats to StJohn UP school, though its report mentions none. The check and the second agent both let it pass ([case 4](eval/results/AGENT_LOG.md#4-thrissur-annamanada-stjohn-up-school)).

<details>
<summary><b>More limits</b></summary>

- **Words of distress are matched, not understood.** "Nobody is trapped" goes to the queue as well, and is marked urgent when a person sends it. The card names the word, so whoever reads it sees why.
- **The reading load is high at small α.** At α = 2% people read most messages. That is the price of the limit with this classifier.
- **One LLM run on a small sample.** The LLM alone and LLM promotion ran once, with one model, on 500 messages. The accuracy of the extracted fields (needs, place, people) is not measured.
- **The check reads no sense.** It does not prove that a report is true, that the claims of a draft belong together or that the team is the right one. It let 4 of 12 planted wrong teams pass.
- **Nobody has measured how often a dispatcher would approve.** The agents' record counts that in every run, but no dispatcher has worked with it yet, and it starts anew with the next run.
- **Reports without a common place.** When the reports of a draft name no place in common, the console asks the person to check that one team can serve them. The draft still passes.
- **The count for the second agent is prepared.** [`review_cases.json`](backend/crates/cli/review_cases.json) has 23 drafts with a known flaw and 10 without, and `siaga-cli review-drafts` asks about each of them once.
- **What the agents say about their work is not checked.** The console shows sentences such as why there is nothing to assign, or what the second agent objects to, as the agents' own words.
- **Posts that give orders.** How often the real model obeys one has not been measured. Such a post can talk its own card up the queue, since the LLM may raise a card.
- **The log is chained, not signed.** Whoever can write to the database can cut a log off at the end or write all of it anew, and that shows only against a copy from before.
- **The log holds ids and hashes.** The words of the reports and drafts are deleted with the run.
- **No phone number and no feed of its own.** The address for an SMS gateway is tested with the form Twilio documents, not with a real number, and nothing reads X or another network.
- **One question, one answer.** After a question by SMS the sender's next message counts as the answer, whatever it says. Someone who reports for several people does better on the page.
- **Free hosting.** The hosted API runs on a free instance with 0.1 CPU that sleeps when idle. Until January 10 it asks for its own health page every five minutes, which keeps it awake.
- **Dense events play slower.** On that instance a dense event at a high speed plays slower than the speed you chose, because the replay waits for the gate.

</details>

## 🙏 Credits and licence

The code is under the [MIT License](LICENSE). Files derived from the HumAID dataset, among them the posts quoted on this page, stay under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), for non-commercial use only.

<details>
<summary><b>Everything that others made</b></summary>

| What | From |
|---|---|
| **Data** | HumAID (CC BY-NC-SA 4.0), GeoNames `cities15000` (CC BY 4.0), OpenStreetMap (ODbL) |
| **Embedding** | `all-MiniLM-L6-v2`, in Qdrant's ONNX export (Apache-2.0) |
| **Language model** | AI Singapore's Nemotron SEA-LION (MIT), hosted by Adaption |
| **Other LLM services** | Gemini, Groq and free OpenRouter models, asked when Adaption does not answer |
| **Map** | MapLibre GL, OpenFreeMap tiles, OpenMapTiles schema |
| **Fonts** | Barlow Condensed, Public Sans and JetBrains Mono (SIL OFL 1.1), through Fontsource |
| **Interface** | React, React Router, Vite, Tailwind CSS, Motion, Lenis |
| **Landing page** | Components from Animate UI and Aceternity UI, techniques from 21st.dev, layout patterns from 8B |
| **Design notes** | The format of awesome-design-md |
| **Server** | axum, tokio, sqlx, fastembed, ONNX Runtime, statrs, PostgreSQL, Caddy |
| **Training** | scikit-learn, NumPy, SciPy |
| **Building and hosting** | GitHub Actions, GHCR, Docker, Render, Neon, Vercel |

</details>

[CREDITS.md](CREDITS.md) lists every source, licence and package. Siaga was built for the [Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/) in December 2026.
