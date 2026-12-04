# Demo video script (3:30)

Target length 3:30 (Devpost allows 2 to 4 minutes). Upload to YouTube as public or unlisted, check it in a private window, then put the link in `README.md` (first line), `frontend/src/landing/links.ts` (`LINKS.video`) and the Devpost form.

Every number spoken here is in the README, which is generated from the result files. If the results change before recording, read the new numbers from the README's first section and its tables.

## Before recording

- Browser: a private window at 1440×900, zoom 100%, no extensions, system dark mode.
- Open the live landing OWNER-TODO(live-url) a minute before recording, so the free server is awake (the status pill says "Live demo: online").
- No LLM key yet: the console's LLM badge says "LLM down (no API key set, or the provider rejected it)". Leave it; scene 4 uses it. If a key is set by then, use the "with a key" lines in scene 4.
- If the live server cannot be reached, record scenes 2 to 4 from a local server (`make db`, `make api`, `make web`, then http://localhost:5173) and say "running locally" in scene 2, or use **Watch a recorded run** for scene 2 and say "a recorded run"; the recording does not take the dial or the LLM switch.
- Have the README open in a second tab, scrolled to "The guarantee, in plain words".

## Scenes

### 1. 0:00–0:20 · The problem and the claim

**On screen:** the landing page hero (OWNER-TODO(live-url)), the flow of real posts moving past the yellow τ line. Hold still; do not scroll yet.

**Narration:**
"When a disaster hits, a relief post gets messages faster than anyone can read them. Siaga decides which ones a person must read now, and it says up front how many urgent messages it may miss. At five percent, it missed 1.8% of urgent messages on held-out data, while people read 56.6% of all messages instead of every one."

### 2. 0:20–1:20 · Live replay

**On screen:** click **Open live console** (URL `/console?event=…`). On the boot screen, keep the suggested event and click **Start replay**. Let it run. Point the cursor, in turn, at: the queue of cards above the τ line; one red card (open it: original text, class, scores, the decision receipt); **Summary below the line**; the map with incidents; the **Guarantees** panel; the **Replay** progress and speed.

**Narration:**
"This is a real disaster from the HumAID dataset, replayed in its original order and rhythm, sped up. Each message is embedded and scored by a small classifier inside the Rust server. Above the yellow line is the dispatcher's queue; below it, a summary that is still searchable. Every decision is stored with a receipt: the scores, the thresholds and the α in force.

The model you are watching was trained and calibrated without this disaster, so this is out of sample. Places in the messages are geocoded offline and grouped into incidents on the map.

The guarantee panel tracks the miss rate as the replay runs, from the dataset's own labels, with its confidence interval. In production, dispatcher labels and a random audit sample below the line would take their place."

(If recorded from **Watch a recorded run**, add: "This is a recorded run of the same server, labelled as such on every card.")

### 3. 1:20–1:50 · The α dial

**On screen:** in the right column, move the α dial from **10%** to **2%**. The τ line drops, the queue grows, **Read by people** goes up. Hover a disabled stop if there is one, to show its reason.

**Narration:**
"The operator picks α, the share of urgent messages Siaga may miss. Moving from ten percent to two percent lowers the line: more messages go to people, and the share they read goes up. That is the trade-off. A smaller α means a safer queue and more reading. If the calibration data cannot back an α, the dial says so and does not offer it."

### 4. 1:50–2:20 · The LLM goes down

**On screen:** the LLM badge, then click **Simulate LLM down**. Show the badge change and the **Guarantees** panel unchanged. Open a queue card to show it has no LLM fields.

**Narration (no key, the current state):**
"An LLM can fill in needs, places and head counts, and lift a borderline message into the queue. It can never take one out. Right now the LLM is off: no key is set, so its circuit breaker is open. Pressing 'Simulate LLM down' changes nothing that matters: the gate keeps sorting every message, and the guarantee holds, because it never depended on the LLM. Only the extra fields are missing."

**Narration (with a key):**
"Here the LLM is on, filling in needs, places and head counts for queued messages and lifting borderline ones up, never down. I press 'Simulate LLM down'. The breaker opens, the badge changes, and the guarantee panel stays the same: the gate never needed the LLM. Only the extra fields are gone."

### 5. 2:20–3:10 · How it is built and how well it works

**On screen:** the README tab. Scroll through: the Mermaid architecture diagram (pause 10 s); the in-distribution table; the leave-one-event-out table; the line "Two of the 18 held-out disasters went over α = 5%"; the load-test table.

**Narration:**
"One Rust service does the online work: ingest with deduplication, a Postgres job queue, gate workers with the embedding model, the LLM worker outside the decision path, and a live stream to the console. Python trains and calibrates offline. The evaluation was pre-registered before the first model was trained, with one disaster locked away until the end.

On the test split, at five percent, a keyword filter missed 6.7% of urgent messages, a classifier with a fixed 0.5 threshold missed 25.2%, and Siaga 1.8%. The honest test is a disaster it has never seen: holding out each of 18 disasters in turn, Siaga stayed within five percent on 16 of 18; two went over, and we report them.

Under a ten-times spike, five hundred messages a second for a minute on our build machine, ingest answered with a p95 of 8.6 milliseconds, no errors, and every message was decided once the queue drained."

### 6. 3:10–3:30 · Limits and how to check

**On screen:** the README "Limits" section, then "Reproduce" with `make eval`, then the repository URL https://github.com/lidxgoesgiri/siaga.

**Narration:**
"The limits: the guarantee needs new messages to look like the calibration data; the evaluation is English only; the LLM results are not in yet; and at small α people still read most messages. Every number in this video comes from a result file in the repository, and `make eval` reproduces them. The code is at github.com/lidxgoesgiri/siaga."

## After recording

- Length between 3:00 and 4:00; captions on (YouTube auto-captions, checked for "Siaga", "α" and "Clopper–Pearson").
- Title: "Siaga: disaster-message triage with a stated limit on missed urgent messages".
- Description: the tagline from `docs/submission/devpost.md`, the live URL and the repository URL.
