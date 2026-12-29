<div align="center">

# Siaga

**Siaga turns the messages of a disaster into the next assignment for a team in the field.** Two AI agents draft and review it, plain code looks up every quote, number, name and place of it in the reports, and a person approves. The urgent messages come first, and Siaga states how many of them it may miss: at most 2%, 5% or 10%, with 95% confidence.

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

**Live demo:** https://siaga-three.vercel.app · **Guided tour:** https://siaga-three.vercel.app/console?source=recorded · **Video (3:00):** https://youtu.be/xljjyl8BjXE · **Devpost:** [Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/)

No login needed.

![The Siaga console in its guided tour: a draft of the agent with the posts it quotes and every step, among them the check in code that sent the first version back, the buttons for a decision, and beside it the incident map, the α dial, two bars for how much has to be read and the guarantee panel](frontend/src/landing/assets/console-preview.webp)

_The guided tour of a recorded run, Kerala floods 2018: code sent the agent's first version back, because no report holds the number 4042. The second one waits for a person._

</div>

## TL;DR

- **What it is.** Messages come in, an assignment goes out. A small classifier puts the urgent messages first, and whatever Siaga can safely set aside goes to a summary that stays searchable. Where urgent reports gather at one place, an AI agent reads them, searches for more and drafts one assignment. Plain code compares the draft with the reports, a second agent looks for what code cannot see, a person approves, and the team gets the job on its phone.
- **Who it is for.** Dispatchers who cannot read every message in time. They pick the share of urgent messages Siaga may miss: at most 2%, 5% or 10%.
- **Why it is different.** The agents are checked, not trusted: a number or a place that no report holds sends the draft back with the reason, and nothing is assigned until a person approves. Each of those answers also rates the agents: once it is proven that more than one in four of their drafts needs a correction, they go off duty and rules write the next ones. What the gate sets aside has a limit, a statistical guarantee: it holds with 95% confidence, as long as new messages resemble the calibration data. No LLM decides what is hidden: it may move a message up but never out.
- **How to check it.** [One case of the agents](#-one-case-step-by-step) is on this page, from the posts to the assignment. The protocol was pre-registered, the demo replays real posts through a model trained without that disaster, and the tables on this page are generated from files committed here.

Built for the [Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/) in its build window, December 1–31, 2026.

## 🎮 Try it in two minutes

**[Take the tour](https://siaga-three.vercel.app/console?source=recorded)**: five steps through a recorded run of the Kerala floods (2018), from the first post to an assignment that waits for your decision. It plays in the browser, without the server.

Then open the [live console](https://siaga-three.vercel.app/console). It offers a replay of the same floods at 300×; any of the 19 disasters can be picked in the same form.

1. **Watch it sort.** Posts arrive in their original rhythm, sped up. Those above the line fill the queue, requests for help on top; the rest fold into the summary, and incidents appear on the map. The line under **Queue** counts how many posts one has to read to meet 90% of the urgent ones so far: from the top, and in the order they came.
2. **Decide a draft.** After a few seconds the agent's first draft stands above the queue. Open its steps to see what it read, what it searched for and what was sent back, press a cited report to see its card, then approve it, send another team or dismiss it. After an approval a link beside the draft opens what that team sees on its phone: take the job there, and the draft and its cards say so. Dismiss the first three drafts that the second agent does not object to, and the agents go off duty until you call them back. The **Activity log** in the right panel lists all of it, and **Check the sealed log** there has your browser recompute the hash of every proposal and decision.
3. **Move the limit.** From 10% to 2% the line drops: the queue grows, and people read more.
4. **Simulate LLM down.** The badge changes and the guarantee panel still holds, because the gate never needed the LLM.
5. **Try a message.** Type "Bridge collapsed with cars on it, send rescue". Its scores leave it under the line at 5%, but "collapsed" is a plain word of distress: it brings the message to the queue and marks it urgent. Under the box stands a QR code: scan it with a phone, send a report, and the console says where it ended up.
6. **Sort your own messages.** [Paste up to 300, open a CSV file or take the practice list](https://siaga-three.vercel.app/console?event=own_messages). The queue, the map and the drafts come from that list, and the result comes back as a CSV. With a column named `urgent` in the file the console also says which of the marked messages the line missed; the practice list brings such marks, so turn α to 10% and it names one. **Draw a message** lets you read what was set aside, in random order, and says after each one how many urgent messages can be among them.
7. **See the guarantee fail, and the answer to it.** Replay Hurricane Dorian (2019) at 10%. Its urgent posts slip below the line, the alarm fires, and the guardrail lowers the limit by itself, step by step, with the evidence in the panel.

> [!TIP]
> **Server asleep or busy?** The tour needs none: it plays a real run of the hosted demo and labels every card "recorded run".

## 🚨 The problem

In a disaster the urgent posts arrive buried in everything else. In Hurricane Maria 7,278 labelled tweets came in, and 1,013 of them were urgent: someone hurt, missing or asking for help. Whoever reads in order of arrival reaches them late, behind damage reports, sympathy and news.

Few desks have the people to read them all. In a [survey of 397 US counties](https://www.naco.org/sites/default/files/documents/Emergency%20Management%20in%20County%20Government_03.25.19.pdf) (2018), the emergency agency of a county with under 50,000 residents had 1.14 full-time employees on average, and a quarter of all counties gave social media in a disaster to one employee, next to their other duties. After Hurricane Irma, counties in Florida [reported](https://par.nsf.gov/servlets/purl/10443710) between one or two people per shift and 18 for public information and social media, and 43% of them named capacity as a problem. One city's emergency manager compared the flow to "drinking water out of a fire hydrant".

A keyword list or a classifier with a fixed threshold cuts the reading, but neither says how many urgent messages it hides. On the test data the keyword list misses more of them than a limit of 5% allows, and the fixed threshold misses a quarter ([Evaluation](#-evaluation)).

## 🧭 One case, step by step

Aluva in the recorded run of the Kerala floods (2018). The posts are real, and the steps are the run's own log; [the tour](https://siaga-three.vercel.app/console?source=recorded) plays them.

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

**[The agents' log](eval/results/AGENT_LOG.md)** has every case of this run: who read, wrote, checked or sent back what, at which second, and the words each draft relies on.

## 🛟 How Siaga works

Siaga does two things: it decides which message a person reads first, and it turns the reports of one place into an assignment.

```mermaid
---
config:
  flowchart:
    wrappingWidth: 180
    rankSpacing: 25
    nodeSpacing: 30
---
flowchart TB
  M[Message] --> C[Gate<br/>urgent? asks for help?]
  C -->|otherwise| S[Low-priority summary<br/>searchable]
  C -->|"either score above its line,<br/>or a word of distress"| Q[Dispatcher queue<br/>requests for help first]
  Q -->|"two urgent reports<br/>at one place"| A[Writer agent<br/>reads, searches,<br/>drafts one assignment]
  A --> K[Check in plain code<br/>every quote, number,<br/>name and place]
  K -->|in no report| A
  K --> V[Reviewer agent<br/>two jobs? wrong team?<br/>an item nobody<br/>asked for?]
  V -->|objects| A
  V --> D[A person<br/>approves, sends another<br/>team or dismisses]
  D --> T[The team<br/>gets the job<br/>on its phone]
  classDef agent stroke-width:3px
  class A,V agent
```

**Which message first**

1. **Score.** A sentence embedding (`all-MiniLM-L6-v2`) and one logistic regression give each message two scores: s₀, how likely it is urgent, and s₁, how likely it is a request for help.
2. **Calibrate.** For each score Siaga picks a threshold τ, the line, on labelled messages the classifier never trained on. With 95% confidence, at most the chosen share α of each kind falls below it.
3. **Gate.** A message goes to the queue when either score clears its threshold, and so does one with a plain word of distress, such as "trapped" or "send rescue". The rest go to the summary, and a random 3% of them to an audit sample.
4. **Order.** Likely requests for help lead the queue, then come all other cards, in both parts the most likely urgent first. From s₀ = 0.5 a card is labelled *Urgent*, under that *To check*. A plain word of distress makes a message that a person sends *Urgent* at any score; in a replayed post such a word is mostly news, so there it only brings the post to the queue. The line is set low so that little is missed, which is why most cards are there to be ruled out.
5. **Extract, upward only.** An LLM fills in structured fields for the requests for help and may move a borderline message up into the queue. It never moves one out, and a summary with a number that the message does not give is left off the card.

**From the reports to the assignment**

6. **Ask where.** No team can go to a report without a place, and most cries for help name none: in the recorded run 85 of the 127 likely urgent requests for help name no town that the map knows. The people behind old posts cannot be asked, but whoever reports to Siaga gets the question at once, on the phone page or as the reply to the SMS: where are you? The answer goes onto the card, and with it the report reaches the map and the agents. A rule asks, so it works without an LLM.
7. **Draft.** Two likely urgent reports at one place open a case. An LLM agent reads the reports, may search the replay for more, and drafts one assignment for one team, with the words it relies on.
8. **Check.** Plain code compares the draft with the reports it cites: every quote word for word, every number, name and place. What none of them holds sends the draft back with the reason: in the recorded run one draft had added up the people of several reports to 4,042, a number that none of them says, and the next version left it out.
9. **Review.** A second agent reads what passed and looks for what code cannot see: two jobs in one, the wrong team, an item that nobody asked for. Its first objection sends the draft back; after a second one the draft goes to the person with the objection written on it. In the recorded run it read five drafts, agreed with two and objected to three, also after they had been written again.
10. **Decide.** A person approves the draft, sends another team or dismisses it. The team finds the job on its phone, takes it there and says when it is done.
11. **Keep the record.** Each decision is also a measurement of the agents: a draft approved for the team it names counts as right, one sent to another team or dismissed as corrected. A draft that the second agent still objects to is not counted: there the agents themselves ask for a decision. Once the record proves, with 95% confidence, that more than one in four needs a correction, the agents go off duty and rules write the next drafts, until a person calls them back.

When the LLM is wrong, slow or down, the limit still holds and only the reading load changes; the drafts then come from rules, and say so.

## 📐 The guarantee, in plain words

With 95% confidence, at most α of the urgent messages fall below their threshold, and at most α of the requests for help fall below theirs. α is the limit a person picks: 2%, 5% or 10%.

- **What counts as urgent** ("P0" in the tables): three HumAID classes, `requests_or_urgent_needs`, `injured_or_dead_people` and `missing_or_found_people`.
- **What counts as a miss:** an urgent message under both thresholds, even when a word of distress brought it to a person. Those words and the LLM can only add messages to the queue, and the promise does not count on them.
- **How a threshold is set.** Siaga scans upward from the lowest one and stops at the first whose exact upper bound on the miss rate (Clopper–Pearson) exceeds α. The one before it becomes τ. The 5% chance that a bound fails is split between the two scores.

> [!IMPORTANT]
> **The assumption.** New messages must resemble the calibration messages. A new disaster can break that, so the evaluation also holds out each disaster in turn and reports where the limit failed.

**When the assumption breaks, Siaga notices and responds.** During a replay the guarantee panel measures the miss rate on the posts' dataset labels, corrected by the dispatcher's "wrong class". Its bounds are an *anytime-valid confidence sequence* (a beta-mixture test martingale with Ville's inequality), so they hold however often they are read; a bound made for one look and checked after every message would raise a false alarm in about 14% of runs instead of 2.5% (`backend/crates/core/src/stats.rs`). When the lower bound rises above α, the alarm fires and the **shift guardrail** lowers α by itself to the next step where both guarantees are certified, which can only send more messages to people, and writes the evidence to the audit log. Hurricane Dorian (2019) is the event where this matters: held out of training, it missed 16.3% of urgent messages at α = 5%.

**The agents have a limit as well.** Nobody can promise in advance how good the drafts of a language model are, so Siaga measures them while it runs. The answers of the people who decide are the data, and a confidence sequence of the same kind bounds the share of drafts that need a correction. When its lower bound rises above one in four, the agents lose their duty (`backend/crates/core/src/agent.rs`); the [landing page](https://siaga-three.vercel.app/#agent) lets you try the rule. Agents that are always wrong leave after three answers, agents that are wrong half the time after 20 in the median, and agents exactly at the limit leave by mistake in 3.4% of runs of 200 answers. A draft that went to the person with an objection on it does not count, because the person was warned.

**On past messages a desk has labelled itself**, the console compares: it names the urgent ones the line set aside, says how many messages to read from the top to meet 90% of them and how many in the order they came, and bounds the share it misses with 95% confidence. The bound is the Clopper–Pearson bound of the guarantee, split over the three values of α, so it holds for whichever one the desk settles on after trying them all (`frontend/src/console/own/most-missed.ts`).

**On messages nobody has labelled** there is no miss rate to show. A person can check the line instead: the console draws the messages it set aside in random order, the person says which are urgent, and after each one it gives the largest number of urgent messages there can be among them, with 95% confidence. After 40 of 120 without an urgent one that is 8. The bound comes from the same kind of martingale, for draws without replacement, so it holds at whatever message the person stops (`frontend/src/console/own/most-urgent.ts`).

<!-- tables:begin headline -->
- **The limit.** With α = 5%, at most 5% of urgent messages skip the dispatcher's queue, with 95% confidence, as long as new messages resemble the calibration data. On the held-out test split Siaga missed 1.8% [1.3%, 2.5%] of urgent messages and 3.5% [2.1%, 5.5%] of requests for help.
- **The cost of the limit.** People read 56.6% of messages instead of all of them, 43.4% fewer.
- **A disaster it has never seen.** Trained and calibrated without the event, Siaga stayed within 5% on 16 of 18 events (pooled miss rate 1.8% [1.5%, 2.1%]), with people reading 65.3% of messages.
- **What a dispatcher meets first.** On the same held-out events 47.8% of the first 20 cards are requests for help and 67.5% are urgent, against 2.8% and 23.9% when the queue runs oldest first. Working from the top, a dispatcher has met 90% of the urgent messages after reading 31.4% of all messages, against 86.9% in order of arrival (median event; the queue of `hurricane_dorian_2019` holds fewer than 90% of them).
- **What the check on the agent catches.** We planted 561 errors in the 6 drafts the model wrote in the recorded run, one at a time, and the check in plain code sent back 540 of them. An item that nobody asked for gets past it (0 of 17), which is one reason why a person decides.
- **The data.** 76,484 labelled tweets from 19 disasters (HumAID): 74,604 in the 18 leave-one-event-out events and 1,880 in the lockbox event.

_Sources: `eval/results/in_distribution.json`, `eval/results/loeo.json`, `eval/results/queue_order.json`, `eval/results/agent_check.json` and `eval/results/lockbox.json`; brackets are 95% Clopper-Pearson intervals._
<!-- tables:end headline -->

## ✨ Features

| Feature | What it does |
|---|---|
| 🧭 **Two agents and a check** | One agent turns the reports of one place into one assignment, plain code looks up its quotes, numbers, names and places, a second agent reviews it. Every step is on the screen: what was read, searched for and sent back, by whom and why. |
| 🎚️ **The α dial** | Moves the line between 2%, 5% and 10% and re-gates every message nobody has acted on. Values the calibration data cannot certify are disabled, with the reason. |
| **Guarantee panel** | Shows each guarantee's calibration next to the running miss rate and its bounds. When that rate is above α but rests on too few labels to raise the alarm, the panel says so. |
| 🛡️ **Shift guardrail** | Lowers α one certified step when a guarantee's alarm fires, and never raises it. On by default; one switch per run. |
| ⚖️ **The agents' record** | Counts how many of the agents' drafts people kept as written. When it proves that more than one in four needs a correction, rules write the drafts until somebody calls the agents back. |
| **Activity log** | Who proposed, checked and decided what, and when, in one list: every step of the agents, the last action on each report and, while the page is open, what the guardrail did. It downloads as a CSV for the report after the event, with the date, time and activity that the [ICS 214 activity log](https://www.nvfc.org/wp-content/uploads/2018/06/nims-ics-forms-booklet.pdf) of US incident command asks for. |
| **Sealed log** | The server's own log of a live run: what the agents proposed and from which reports, who approved it, every action and every change of α. Each entry holds the hash of the one before it, so an earlier one cannot be changed, moved or taken out without breaking the chain. The console checks it with one click, and [a script](scripts/verify_audit.py) checks a copy without the server. The recorded run brings [the log it got](frontend/public/data/recorded-run-log.txt). |
| 📋 **Your own messages** | Puts a pasted list or a file through the same gate, map and drafts, compares the queue with the marks the file brings, and lets a person check what was set aside. No text goes to a language model unless the box for it is ticked; without one, rules write the drafts. |
| **Receipts** | Keep the scores, thresholds, model and calibration versions of every decision. A receipt never changes; what a dispatcher does is stored next to it. |
| **Dispatcher actions** | Acknowledge a card, assign it to search and rescue, medical or logistics, or mark its class as wrong; each can be undone for 5 seconds. Keyboard: `j`/`k` move, `a` acknowledge, `t` assign, `x` wrong class, `u` undo. |
| **Shared run** | The address of a run opens the same queue on another screen, and again after a reload. On [a desk's own server](infra/desk/README.md) people sign in, find the open run on the start screen, and each action says who took it. |
| 🗺️ **Incident map** | Clusters queued messages that name a place. Places resolve offline against GeoNames `cities15000`; red marks a likely urgent card that nobody has acted on. |
| **Searchable summary** | Holds the messages below the line, with counts per class and a search box. |
| **Webhook** | `POST /v1/messages` takes messages from any source, with a bearer token, deduplication, size and rate limits. |
| **Report link** | A QR code for people in the field. It opens a page on their phone that sends reports to the run and shows them nothing of it. A report that names no town gets a question back: where is it? An SMS gateway can report with the same key, in the form Twilio posts for an incoming SMS or WhatsApp message, and sends the question to the person as a reply. |
| **A page for each team** | A QR code per team, under "Teams in the field". It opens a page on the team's phone that shows what the desk has assigned to it and nothing else of the run. The team takes a job there and says when it is done, and both show on the cards and on the draft. |
| 🤖 **MCP server** | Lets an agent read a run with eight read-only tools ([below](#-for-agents-the-mcp-server)). |

## 💼 Putting it to work

Siaga is a research demo; no agency uses it. This is what running it at a desk would take.

| Question | Answer |
|---|---|
| **Who runs it** | A desk that gets more messages in a disaster than it can read in time: an emergency operations centre, an aid organisation's hotline, the outage desk of a utility. The United States alone has 3,069 counties, and 88% of those in the [survey](#-the-problem) have set up an emergency agency by ordinance or resolution. |
| **What they gain** | On held-out disasters, 90% of the urgent messages after 31.4% of the reading instead of 86.9% (median event). At ten seconds a message, which is an assumption, that is 6.6 hours instead of 17.7 for the 7,278 messages of Hurricane Maria. Then a draft of who to send where, with the words it relies on. |
| **What they bring** | Past messages with a type each, in a CSV file. The limit holds for messages like the ones it was calibrated on, so each desk sets a line of its own: [one command](ml/README.md#a-model-of-a-desks-own) trains a model on half of the messages and sets the line with the other half. Nothing of HumAID, whose licence is non-commercial, is in the result, and the code is MIT. 72 urgent messages in the file certify a line at α = 10%, 144 at 5% and 366 at 2%, and more of them let the line rise. |
| **How they check it on their own messages** | Before a disaster, with past messages: a CSV with a column named `urgent`, and the console says which of the marked ones the line would have missed. During one, without labels: someone reads a random part of what was set aside. The console says how many urgent messages there can be among all of it, and an urgent one they find goes to a team from there. |
| **How messages get in** | A list in the console, a page that people in the field open on their phones, an SMS gateway, or a program that posts to the webhook. The hosted demo takes 300 messages a run and stops a run after an hour; on a server of its own a desk's programs send as many as they want, and a run stays open until somebody ends it, at most 30 days. |
| **How a job reaches the team** | On a page for its phone, without an account: what to do, where, and the reports behind it. The team answers there that it takes the job and that it is done, so nobody at the desk has to ask. The page looks for news every five seconds while it is open; it does not wake a phone that is locked. |
| **What is left to look into later** | Decisions in an emergency are examined afterwards. The UK's [joint doctrine](https://www.jesip.org.uk/uploads/media/pdf/Joint%20Doctrine/JESIP_Joint_Doctrine_Guide_OCT21.pdf) for its emergency services wants each one in a log, with its reasons, who acts on it and the time (8.5), and counts incident logs among what courts and public inquiries may want to see (12). The sealed log holds the decision, who took it, when, and the reports behind it, and it stays when the run is deleted. It does not ask people for their reasons. |
| **How they run it** | On one machine with Docker: [`infra/desk`](infra/desk/README.md) starts the site, the API and the database behind a sign-in per person. A name for the screen on the wall can look but not act. A script then checks from outside what is open and what is not; CI runs it on every change there. |
| **What it costs to run** | The gate makes no paid call. The hosted demo runs on free plans, its server on a tenth of a CPU and 512 MB; half a CPU with the same memory costs [$7 a month at Render](https://render.com/pricing) (December 2026). The LLM is optional: 0.0020 Adaption credits per 1,000 messages for promotion at α = 5%, and at most four answers per case for the agent that writes and two for the one that reviews. |
| **What a price could rest on** | A fee per desk and the calibration on its messages. A message costs next to nothing, so a disaster that multiplies the volume does not multiply the bill. Desks already pay for software by the year: North Port, Florida, was quoted [$11,340 for 25 users of WebEOC](https://content.govdelivery.com/attachments/FLNORTHPORT/2024/09/13/file_attachments/2997667/SS24-32%20Notice%20of%20Intent%20-%20Juvare%20Complete%20Packet.pdf) (2024), Hall County, Georgia, had a year of mass alerts [for $64,914.71](https://agendapub.hallcounty.org/item/4043) on its board's agenda (2025), and Dataminr First Alert, which looks for events in public data, [lists at $30,000 per user](https://aws.amazon.com/marketplace/pp/prodview-7eav2xsxvnupy) (December 2026). Siaga replaces none of these; they show the size of such budgets. |
| **What is still missing** | Finer roles than looking and acting, and an adapter for a given dispatch system. One can already [read a team's list and answer for the team over the API](infra/desk/README.md#work-in-it), but nobody has connected any. |

<!-- tables:begin desk -->
**What 1,000 labels buy.** A model trained and calibrated on 1,000 labelled messages of other disasters, and on nothing else, meets 90% of the urgent messages of a new one after reading 48.2% of all messages, against 31.6% with the published model and 86.9% in order of arrival; its line at α = 10% held in 81 of 90 trials. With the first 1,000 messages of the disaster itself it takes 46.2%, but the line held only in 37 of 55, because later messages differ from the first ones. Exploratory, not pre-registered.

_Source: `eval/results/desk_labels.json`, commit `710a4330557a`, generated 2026-12-26T18:13:32Z._
<!-- tables:end desk -->

## 🧪 Evaluation

The protocol is pre-registered in [`eval/PREREGISTRATION.md`](eval/PREREGISTRATION.md), committed before any model was trained: the classes, the α grid, the splits, the baselines, and one lockbox disaster that was opened once at the end. The evaluation refuses to run without that commit. The first run started seven seconds after it, and its results were committed 54 minutes later.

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

**[All tables](eval/results/README_TABLES.md)**: requests for help, every held-out disaster, the lockbox, the order of the queue, the planted errors, a desk's own labels, the LLM on 500 messages.

- **The promise covers messages like the ones the model learned from,** the first rate of each row. The second rate holds out each of the 18 disasters in turn (leave-one-event-out), which is what the demo replays. Two of the 18 went over α = 5%: the assumption failing on new data, and the reason why the console tracks the running miss rate.
- **The price is reading.** The calibrated thresholds stay under α, and the reading load grows as α shrinks.
- **An LLM alone reads little and misses a lot:** 16 of 69 urgent messages (23.2%) on a sample of 500, with 15.6% read. On the same messages Siaga at α = 5% missed 1, with 63.0% read. The LLM's label has no threshold to move, so nothing says in advance how much it will miss.
- **LLM promotion changed little.** Of the messages just under the line it moved up none of 20 at α = 5% and 3 of 17 at α = 10%, one of them urgent.
- **The agent changes more.** In the recorded run its 6 drafts cite 19 posts. The classifier had scored 9 of them under 0.5, so the queue did not mark them urgent, and 8 of those 9 are urgent by the dataset's labels.

`uv run siaga-eval tables` (in `ml/`) writes the generated blocks of this page from the result files and the draft sample, and the agents' log from the recorded run; CI fails when one of them differs.

## ⚡ Scale

<!-- tables:begin load -->
| Scenario | Rate, duration | LLM | Requests | Errors | Latency p50 / p95 / p99 | Distinct messages stored | Decided | Peak queue | Drain |
|---|---|---|---|---|---|---|---|---|---|
| `steady` | 50/s for 300 s | on | 15,000 | 0 | 1.4 / 2.2 / 3.4 ms | 9,892 | 9,892 | 1 | under 1 s |
| `spike_10x` | 500/s for 60 s | on | 30,000 | 0 | 3.1 / 8.6 / 11.9 ms | 19,740 | 19,740 | 12,073 | 83 s |
| `spike_10x_llm_off` | 500/s for 60 s | off | 30,000 | 0 | 1.9 / 4.4 / 7.2 ms | 19,706 | 19,706 | 11,302 | 78 s |

Measured on the build machine, not on the hosted instance: Intel(R) Xeon(R) Processor @ 2.30GHz, 4 vCPUs, 15.71 GB RAM, Linux 6.18.44-fc-v1252. Tool: oha 1.17.0, against `POST /v1/messages`.

_Source: `loadtest/results/{steady,spike_10x,spike_10x_llm_off}.json`, commit `855bce531cc1`._
<!-- tables:end load -->

"Requests" counts every request sent. Some repeat a message, which the server deduplicates, so fewer distinct messages are stored; every stored one got a decision. Ingest stays fast in a spike because it only stores the message and a job in one transaction, and the gate works through the backlog afterwards ("Drain"). No provider key was set on that machine, so the LLM path sent no requests. The hosted instance (0.1 CPU) was not load tested.

## 🎭 What is real and what is simulated

| Part | Status | Details |
|---|---|---|
| Messages | **Real** | 76,484 labelled tweets from 19 disasters of 2016–2019 ([HumAID](https://huggingface.co/datasets/QCRI/HumAID-events)), in their original order and rhythm, sped up. A gap of more than half an hour is played as half an hour. Nothing is read live from social media. |
| Classifier and thresholds | **Real** | Trained and calibrated offline on HumAID; a replay uses the model trained without its event. The embedding runs inside the Rust server, and its scores match Python's within 1e-5 on 2,000 messages, checked in CI. |
| A visitor's own messages | **Real, not measured** | The same gate, map and drafts, with the final model, trained on the 18 events outside the lockbox. The console counts misses only against marks the list brings; the check of what was set aside rests on the reader's own verdicts. Marks and verdicts stay in the browser. The practice list is 48 made-up messages of a typhoon drill, 21 of them marked as urgent by us. |
| Running miss rate | **Dataset labels, corrected by dispatchers** | Messages without a dataset label are not measured. In production a random audit sample with a verdict on every card would be needed, and the guardrail does not act without one. |
| LLM fields, promotion and the two agents | **Real on the hosted demo** | `nemotron-SEA-LION-v4.8-120b-a12b`, an open model hosted by Adaption, answers against a JSON schema. The fallback to Gemini, Groq and OpenRouter is tested against a mock provider, not on the hosted demo. The check on the drafts and the rules that write one without a model are plain code. |
| The three teams | **Simulated** | An approval is stored next to the gate's receipt and shows on the team's page. Behind that page is whoever opens its link, not a rescue team. |
| "Simulate LLM down" | **Simulated, on purpose** | A switch in the console that forces the LLM's circuit breaker open. |
| LLM alone, and LLM promotion | **Real, on 500 messages** | One run on Dec 22, 2026. 69 of the messages are urgent and 23 ask for help, so the intervals are wide. |
| Recorded run | **Real, recorded** | The first 350 seconds of the Kerala floods at 300× on the hosted demo with both agents on: 20 calls, and the answers the model had given to earlier runs. Nobody decided on its drafts; what you decide while it plays, and the record it gives the agents, stays in your browser. |
| Load test | **Real, on the build machine** | Real requests against the real server and Postgres, with generated messages. |

> [!NOTE]
> **The LLM quota.** The server caps itself at 50 LLM requests a day and 20 a replay, 12 of which are kept back for the agents and typed messages. Answers are kept in Postgres by the hash of the question, so what the model has answered once costs no request in a later replay. These caps keep the demo free; a server of your own sets its own (`SIAGA_LLM_PER_DAY` and the others in [`backend/.env.example`](backend/.env.example)). When the quota is spent or the provider fails, the LLM badge says so, cards show no LLM fields and rules write the drafts.

## 🏗️ Architecture

```mermaid
---
config:
  flowchart:
    wrappingWidth: 180
    rankSpacing: 25
    nodeSpacing: 30
---
flowchart TB
  subgraph Sources
    R[Replay of a HumAID event]
    W[Webhook<br/>POST /v1/messages]
    T[Console:<br/>try a message]
    P[Report link:<br/>phone or SMS gateway,<br/>asks where]
  end
  R & W & T & P --> I[Ingest<br/>dedup, size and rate limits]
  I -->|message + gate job,<br/>one transaction| PG[(Postgres<br/>messages, job queue,<br/>receipts, run log)]
  PG -->|SKIP LOCKED| G[Gate workers<br/>MiniLM embedding,<br/>classifier, thresholds]
  PG --> M[Guarantee monitor<br/>anytime-valid bounds]
  M -->|alarm| GR[Shift guardrail<br/>lower α one step, audit log]
  GR -->|tighter line| G
  PG -->|LISTEN/NOTIFY| E[SSE stream] --> UI[Console<br/>queue, map, α dial,<br/>guarantee panel]
  PG --> MCP[MCP server<br/>POST /mcp, read-only tools] --> AG[Agents]
  G -->|above the line,<br/>or a word of distress| Q[Dispatcher queue<br/>requests for help first]
  G -->|below the line| S[Low-priority summary]
  G -->|random 3% below the line| A[Audit lane]
  Q --> C[Geocoding and incidents<br/>GeoNames, clustering]
  Q <-->|assigned; taken, done| F[A page per team<br/>on its phone]
  Q <-.->|requests for help| L[LLM worker<br/>fills in fields,<br/>promotes upward only;<br/>breakers, quotas]
  S -.->|borderline only| L
  C -.->|two likely urgent reports| D[Two agents<br/>search and draft,<br/>check in plain code,<br/>review]
  D -.->|a person approves| Q
```

Dashed lines are the LLM. It sits outside the decision path: the gate decides queue or summary without it.

- **One binary.** The API, the workers and the event stream are one Rust server. Postgres holds everything that must survive a crash.
- **Nothing is decided twice.** Jobs use `FOR UPDATE SKIP LOCKED` with leases, so a crashed worker's job is claimed again; receipts are immutable and inserted idempotently.
- **The LLM is fenced in.** A JSON schema, a circuit breaker per provider, caps per minute, run and day counted in Postgres, and answers cached by the hash of the question. The text of a message is treated as data.

**What must hold, and the test that holds it:**

| Promise | Test |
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
| By SMS a sender gets at most two questions in half an hour, and their number is kept only as a keyed hash | [`an_sms_that_names_no_town_is_answered_with_the_question_and_the_next_one_is_the_answer`](backend/crates/server/tests/drafts.rs) |
| A phone number in a message is masked before anything is stored | [`a_phone_number_never_reaches_the_database`](backend/crates/server/tests/server.rs) |
| What the agents proposed and what a person approved stand in the log, with the same hash of the same words | [`the_sealed_log_holds_what_the_agents_proposed_and_what_a_person_approved`](backend/crates/server/tests/drafts.rs) |
| An entry that was changed, moved or taken out of the middle shows in any copy of that log | [`test_a_changed_copy_gives_itself_away`](scripts/tests/test_verify_audit.py) |

**When a post gives orders to the model.** Anyone can write a post, so the tests also play a model that obeys one. This is how far the post gets:

| It tries to | What stops it | Test |
|---|---|---|
| End its place in the prompt and speak as the system | The tags that mark a text as data are made harmless inside it | [`the_text_cannot_close_the_data_block`](backend/crates/llm/src/schema.rs), [`a_report_cannot_open_or_close_a_report`](backend/crates/llm/src/agent.rs) |
| Have a team sent, or a draft approved | The agents can search the run and draft, nothing else; only a person's answer assigns | [`a_model_that_obeys_a_post_can_only_quote_it_and_sends_nobody`](backend/crates/server/tests/drafts.rs) |
| Put its numbers and places under somebody else's report | The check sends the draft back, because that report does not hold them. A draft that gets through quotes the post itself, so a person reads whose words it rests on | the same |
| Have a place called safe | The cards stay in the queue, and the place stays red on the map | [`a_model_that_obeys_a_post_and_calls_a_place_safe_hides_no_card`](backend/crates/server/tests/drafts.rs) |
| Leave Siaga, as a formula in a spreadsheet or as an order to an agent that reads over MCP | The downloads keep it a text, and the tools change nothing | [`keeps a text in its cell, so that no spreadsheet runs a part of it`](frontend/src/console/csv.test.ts), [`every_tool_is_read_only_with_an_object_schema`](backend/crates/server/src/mcp.rs) |

Nothing here stops a lie: the check proves that a draft says what its reports say, not that they are true.

The parts one by one are in [DEVELOPMENT.md](DEVELOPMENT.md#the-parts), the server's flow in [its README](backend/crates/server/README.md).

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

## 🤖 For agents: the MCP server

`POST /mcp` is a read-only [Model Context Protocol](https://modelcontextprotocol.io) server over Streamable HTTP. Its eight tools read events, a run, its guarantees, queue, incidents, drafts, receipts and summary; none changes anything. A client connects with the URL alone:

```json
{ "mcpServers": { "siaga": { "type": "http", "url": "https://siaga-api-p38h.onrender.com/mcp" } } }
```

[The tools and examples with `curl`](backend/crates/server/README.md#the-mcp-server).

## 🩹 What broke on the hosted instance

Three failures appeared only there. Each was reproduced before it was fixed, and each fix has a test; [the full account](backend/crates/server/README.md#what-broke-on-the-hosted-instance) has the causes and measurements.

- **The LLM answered with nothing.** Reasoning used up the whole token limit.
- **The API restarted every few minutes.** One batch of 64 long posts needed more than the instance's 512 MB.
- **Extractions stalled for 51 seconds.** Calls waiting for the rate limit held every worker.

## ⚠️ Limits

- **The guarantee needs similar data.** It holds for messages exchangeable with the calibration set. On new disasters it held for most events but not all (see the per-event table in `eval/results/README_TABLES.md`).
- **English only.** HumAID is English. Indonesian messages are processed but their accuracy is not evaluated.
- **Words of distress are matched, not understood.** "Nobody is trapped" goes to the queue as well, and is marked urgent when a person sends it. The card names the word, so whoever reads it sees why.
- **The reading load is high at small α.** At α = 2% people read most messages; that is the price of the limit with this classifier.
- **One LLM run on a small sample.** The LLM-only baseline and LLM promotion ran once, with one model, on 500 messages. The accuracy of the extracted fields (needs, place, people) is not measured.
- **The drafts are checked, not graded.** The check proves that every quote, number, name and place of a draft stands in the reports it cites. It does not prove that a report is true, that the claims of a draft belong together (a number may come from another cited report) or that the team is the right one, and nobody has measured how often a dispatcher would approve. The agents' record counts that in every run, but no dispatcher has worked with it yet, and it starts anew with the next run. When the reports of a draft name no place in common, the console asks the person to check that one team can serve them; the draft still passes. A draft that rules wrote says so.
- **The second agent is not measured yet.** It is a language model too, so it can agree with a bad draft or object to a good one, and nobody has counted how often it does. The drafts for that count, 23 with a known flaw and 10 without, are in [`review_cases.json`](backend/crates/cli/review_cases.json), and `siaga-cli review-drafts` asks about each of them once.
- **What the agents say about their work is not checked.** The check holds the draft to its reports. The sentences around it, such as why there is nothing to assign or what the second agent objects to, are shown as the agents' own words. How often the real model obeys a post that gives it orders has not been measured, and such a post can talk its own card up the queue, since the LLM may raise a card.
- **The log is chained, not signed.** Whoever can write to the database can cut a log off at the end or write all of it anew, and that shows only against a copy from before. The log holds ids and hashes: the words of the reports and drafts are deleted with the run.
- **No number and no feed of its own.** Messages come from a replay, a list in the console, the report page on a phone or a program that posts them. The address for an SMS gateway is tested with the form Twilio documents, not with a real number, and nothing reads X or another network. After a question by SMS the sender's next message counts as the answer, whatever it says, so someone who reports for several people does better on the page.
- **Not an emergency service.** A research demo, not connected to any agency. The HumAID licence (CC BY-NC-SA 4.0) makes it non-commercial.
- **Free hosting.** The hosted API runs on a free instance with 0.1 CPU that sleeps when idle (until January 10 it asks for its own health page every five minutes, which keeps it awake); the load test numbers above come from a larger machine. On it, a dense event at a high speed plays slower than the speed chosen, because the replay waits for the gate.

## 🛠️ Run it locally

You need GNU make, [uv](https://docs.astral.sh/uv/), [rustup](https://rustup.rs/), Node.js 22.22.2 or newer with pnpm 10, and Docker or a Postgres 16 of your own.

```bash
(cd frontend && pnpm install)             # once
(cd ml && uv sync)                        # once; cargo fetches the Rust crates on first build
cp backend/.env.example backend/.env      # once; make api reads it
make db                                   # Postgres on port 5432
make api                                  # the API on port 8080
make web                                  # the frontend dev server, proxying API calls to port 8080
```

`make eval` reproduces the evaluation from the download to the tables: 73 minutes on four CPU cores, with every number identical on a clean clone. That, the load test, every other target and what CI checks are in [DEVELOPMENT.md](DEVELOPMENT.md).

## 📁 Repository layout

| Folder | Contents |
|---|---|
| [`backend/`](backend/README.md) | Rust workspace: the [server](backend/crates/server/README.md), the gate, the LLM, geocoding and a CLI |
| [`frontend/`](frontend/README.md) | React single-page app: the landing page and the console |
| [`ml/`](ml/README.md) | Python: training, calibration and evaluation |
| `eval/` | [The pre-registration](eval/PREREGISTRATION.md), the result files, [their tables](eval/results/README_TABLES.md) and [the agents' log](eval/results/AGENT_LOG.md) |
| [`contracts/`](contracts/README.md) | JSON Schemas, OpenAPI and AsyncAPI; CI validates every committed data file against them |
| [`loadtest/`](loadtest/README.md) | The load test scenarios, their runner and results |
| `data/` | Committed models, calibration, replays, parity scores and event statistics |
| [`infra/desk/`](infra/desk/README.md) | A desk's own server: the site, the API and the database behind a sign-in |
| `infra/`, `scripts/`, `.github/` | Local Postgres, repository scripts, workflows and [the deployment](.github/DEPLOY.md) |
| [DEVELOPMENT.md](DEVELOPMENT.md), [DESIGN.md](DESIGN.md) | Commands and CI; design tokens and rules for both screens |

## 🙏 Credits and licence

- **Code.** [MIT License](LICENSE).
- **Data.** The files derived from the HumAID dataset (the tweet texts in `data/replay/`, `data/parity/`, `frontend/public/data/`, the result files built from them and the posts quoted on this page) stay under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), which allows non-commercial use only.
- **Third-party work.** HumAID, GeoNames and OpenStreetMap data; the `all-MiniLM-L6-v2` embedding model; Adaption, Gemini, Groq and free OpenRouter models; OpenFreeMap and OpenMapTiles for the map; Barlow Condensed, Public Sans and JetBrains Mono; components from Animate UI and Aceternity UI; Motion and Lenis.

Every source, licence and dependency is listed in [CREDITS.md](CREDITS.md).
