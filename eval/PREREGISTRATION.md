# Siaga evaluation: pre-registration

Written and committed on Dec 4, 2026, before any model was trained or scored on HumAID. The commit
that adds this file is recorded as `preregistration_commit` in every result file. Any later change
to the protocol below is listed under "Amendments" with its date and reason, and results produced
before an amendment stay in the history.

The code that implements this protocol is `ml/src/siaga_ml/` (entry point `uv run siaga-eval`,
`make eval`). Constants named below are defined there.

## Data

- **Dataset.** HumAID per event, `QCRI/HumAID-events` on Hugging Face (CC BY-NC-SA 4.0), revision
  `2e7ea23332006f075068b90d401b178d847b447a`: 19 events, 76,484 labeled English tweets, official
  train, dev and test split per event. No tweet id occurs twice.
- **Text.** Phone numbers are masked with `siaga_ml.privacy.mask_phones` when the data is loaded, so
  training, scoring and every committed file see the same text the server embeds. No other cleaning.
- **Time.** A message's time is the timestamp encoded in its tweet id.

## Lockbox

One event is held out of every run until the end. It is drawn with
`random.Random(20261204).choice(sorted(event_ids))` (`siaga_ml.events.draw_lockbox`,
`LOCKBOX_SEED = 20261204`); with the 19 event ids of the revision above, the draw is
**`midwestern_us_floods_2019`** (1,880 messages, 46 P0). The remaining **18 events** form the
evaluation set. The lockbox is opened once (`siaga-eval lockbox --confirm`), after the protocol is
final, and that commit is recorded in `eval/results/lockbox.json` and in the build log.

## Classes and scores

- **P0 (urgent):** `requests_or_urgent_needs`, `injured_or_dead_people`, `missing_or_found_people`.
  The other seven classes are not covered by the guarantee.
- **Requests:** `requests_or_urgent_needs` alone.
- **Embedding:** `sentence-transformers/all-MiniLM-L6-v2` through fastembed (ONNX weights
  `Qdrant/all-MiniLM-L6-v2-onnx`), 384 dimensions, L2-normalised; the model the server runs.
- **Classifier:** multinomial logistic regression (scikit-learn, lbfgs, L2, C = 1.0, max_iter 3000,
  tol 1e-6, no class weights, seed 0) on standardised embeddings (mean and scale fitted on the
  training embeddings). These settings are fixed here and not tuned.
- **Scores:** s0 = sum of the three P0 class probabilities; s1 = probability of
  `requests_or_urgent_needs`.

## Calibration and gate

- **Grid:** α ∈ {2%, 5%, 10%}; δ = 5%, split as δ/2 = 2.5% per score.
- **Thresholds.** For each score and α: n = guarded calibration messages (P0 for s0, requests for
  s1), k(τ) = guarded messages with score below τ, and U(k, n) = BetaInv(1 − δ/2; k + 1, n − k), the
  one-sided Clopper–Pearson upper bound. τ is the largest threshold with U(k(τ), n) ≤ α, found by
  a fixed-sequence scan from small τ upward that stops at the first failure.
- **Not certifiable.** When U(0, n) > α (fewer than 183 guarded messages at α = 2%), that score has
  no threshold at that α; the reason is written into the calibration file and the dial disables it.
- **Gate.** A message is read by people when s0 ≥ τ0 or s1 ≥ τ1, using only the certified
  thresholds at α. If neither score is certified at α, every message goes to people (the safe
  fallback), and such folds are reported.

## Protocols

1. **In-distribution.** Train on the train split of the 18 events, calibrate on their dev split,
   test on their test split. This is the model `final`, and the only setting where results may be
   called "guaranteed".
2. **Leave-one-event-out.** For each of the 18 events e: train on the train split of the other 17,
   calibrate on their dev split, test on every message of e (train, dev and test). Model `loeo-<e>`.
3. **Lockbox.** Once at the end: the `final` model tested on every message of the lockbox event.

## Metrics

All rates come with two-sided 95% Clopper–Pearson intervals.

| Metric | Definition | Reported |
|---|---|---|
| Miss rate P0 (FNR₀) | P0 messages not read / P0 messages | per α, per event and pooled |
| Miss rate requests (FNR₁) | requests not read / requests | per α, per event and pooled |
| Guarantee violations | events whose own FNR exceeds α | per α, leave-one-event-out |
| Read share | messages read by people / all messages | per α |
| P0 precision of the queue | P0 messages read / messages read | per α |
| Macro-F1, accuracy, confusion matrix | 10 classes, most probable class | in-distribution |

Pooled leave-one-event-out rates sum misses and positives over the 18 held-out events. An event with
no positives of a target (for example no requests) has no rate for that target and counts toward
no violation.

## Baselines (same messages)

- **B1, keyword filter.** Read when any of these words is a whole token of the lower-cased text
  (tokens are runs of `a-z0-9`): help, rescue, rescued, trapped, stranded, stuck, need, needs, needed,
  urgent, urgently, emergency, sos, 911, injured, injury, injuries, hurt, wounded, dead, death,
  deaths, died, dies, killed, casualties, toll, bodies, missing, found, survivor, survivors, food,
  water, shelter, medicine, medical, supplies. (`siaga_ml.baselines.KEYWORDS`)
- **B2, LLM only.** A free OpenRouter model, temperature 0, with structured output, picks one of
  the 10 classes for each message; P0 classes are read. A failed call counts as read. Sample: 500
  leave-one-event-out messages, proportional allocation over (event, P0 or not), seed 20261205; 150
  if the daily quota stays at 50 requests. The model id and run date are recorded. If no key is
  available, B2 is reported as not run, with the reason.
- **B3, fixed threshold.** The same leave-one-event-out classifier; read when s0 ≥ 0.5.
- **B4, Siaga.** Calibrated gate above, without LLM promotion. With LLM promotion only if the LLM
  is available.

## Success criteria

- **Primary (in-distribution).** At every α where a guarantee is certifiable, its test FNR is at
  most α. The guarantee is probabilistic, so a single breach is possible with probability ≤ δ; it
  is reported, not hidden.
- **Secondary (usefulness).** In-distribution read share at α = 5% below 100%, compared with B1 and
  B3 on miss rate and read share.
- **Shift (leave-one-event-out).** No success threshold: the guarantee does not cover a new event.
  The number of events above α is reported as found, for every α.

## Planned ablations (if time allows)

δ = 10% instead of 5%; BGE-small instead of MiniLM. Reported as ablations, never in place of the
main results.

## Amendments

- **Dec 14, 2026: phone masking keeps decimal coordinates.** `mask_phones` no longer masks a run
  that reads as a coordinate pair such as `18.4655 -66.1057`: split at spaces, hyphens and
  parentheses, exactly two decimals, each 1 to 3 digits, a dot and at least 4 digits, with a whole
  part of at most 180 that starts with 0 only when it is 0 (a single decimal such as `021.5551234`
  is a phone number and stays masked). Reason: the earlier rule replaced GPS positions in rescue requests with `[phone]`, and a
  dispatcher needs the position. The rule and its test cases are in
  `contracts/fixtures/data/phone-mask-cases.json`; Python and Rust pass the same cases. The result
  files committed before this date were produced with the earlier rule and are not regenerated: the
  change touches only texts that contain such a coordinate run.
- **Dec 14, 2026: how B4 with LLM promotion is measured.** The protocol above only said "with LLM
  promotion only if the LLM is available". Fixed before any LLM run: on B2's sample (the same 500
  messages, seed 20261205), each message is scored by the leave-one-event-out model of its event and
  gated at each alpha with that fold's calibration; every message below the line with g >= 0.8 (the
  server's doubt band) goes to the LLM with the server's prompt and schema
  (`backend/crates/llm/src/schema.rs`), and is read when the answer says `emergency`. A failed call
  promotes nothing. Reported next to the gate alone and B2 on the same messages, with model calls,
  tokens and cost per 1,000 messages (`siaga_ml.llm_promotion`, `siaga-eval siaga-llm`). B2's request
  now also turns reasoning off and records usage; its prompt is unchanged.
- **Dec 14, 2026: B2 and B4 with LLM promotion may ask Gemini or Groq.** The protocol named a free
  OpenRouter model for B2. Fixed before any LLM run: both runners ask the first provider with a key
  in the server's order (Gemini, Groq, OpenRouter), with the same prompts and schemas, temperature 0
  and as little reasoning as the provider allows. B2's model is `SIAGA_B2_MODEL`, else the server's
  model for that provider (`gemini-3.5-flash-lite` or `openai/gpt-oss-20b` by default); B4 with LLM
  promotion uses the server's model. The provider, the model and the run date are recorded. Cost per
  1,000 messages is the cost OpenRouter reports, or the tokens at the provider's list price (recorded
  with the results), whether or not the run itself was billed. Reason: OpenRouter's free tier (50
  requests a day, shared with the live demo) cannot cover the 500-message sample.
- **Dec 22, 2026: B2 and B4 with LLM promotion may ask a model hosted by Adaption.** Fixed before any
  LLM run: the server now asks Adaption first, so the runners' order is Adaption, Gemini, Groq,
  OpenRouter. Sample, prompts, schemas and temperature stay as they are, and reasoning is off
  (`reasoning_effort` `none`). The model was picked by a check that looked only at whether a model
  returns valid JSON and how fast, on 20 made-up messages, never at a result on the sample:
  `gemma-4-26b-a4b-it` did for 18, `qwen4-35b-a3b` for 19 and `nemotron-SEA-LION-v4.8-120b-a12b`
  for all 20, each in about 1.5 seconds (median). The server and both runners use the last. Adaption
  prices in credits and publishes no dollar value for one, so its cost per 1,000 messages is reported
  in credits at its list price. A run stops at the first answer that says the account has no credits
  left. Reason: the demo's LLM moves to Adaption, and the evaluation should measure the model the
  demo uses.
- **Dec 26, 2026: the order of the queue, its label and words of distress.** Not pre-registered: added
  after every run above, on the same held-out events, and described as such wherever it is shown. The
  gate, its scores, its thresholds and every result file above stay as they are.
  The queue ran by g, the distance over the line. The line is so low (s1 passes from about 0.002) that a
  message which is hardly a request could stand far above it and in front of a clear cry for help. The
  queue now runs by s0, high to low, then oldest first; a card with s0 >= 0.5 is labelled "Urgent", any
  other "To check". A message with a plain word of distress (`backend/crates/core/src/net.rs`) goes to
  the queue whatever its scores. It is still counted as missed when it is urgent and under the line, so
  no miss rate in this repository changes. The words were chosen after looking at six of the 18 events,
  so what they find there describes those events and promises nothing about a new one.
  `siaga-eval queue-order` writes `eval/results/queue_order.json`: with the committed leave-one-event-out
  models and calibrations at alpha 5%, once all messages of an event are in, the urgent share of the
  first 20 and 100 cards in this order and oldest first, how much is read from the top until 90% of the
  urgent messages are met, and how much when every message is read in order of arrival, how often the
  label is right, and what the words add.
- **Dec 26, 2026, later the same day: requests for help lead the queue.** Not pre-registered either, and
  chosen on the same held-out events, after ten orders were compared on them. Its numbers describe those
  events and promise nothing about a new one. The gate, its scores, its thresholds, the "Urgent" label and
  every miss rate stay as they are.
  By s0 alone the first cards of a flood were news of its death toll: the model is surest of those, and the
  dataset labels them urgent, but a dispatcher acts on requests for help. A card with s1 >= 0.5 now stands
  in front of every other card. Within both parts the queue runs by s0, high to low, then oldest first.
  The price is fewer urgent posts among the first cards: about 60% of the posts with s1 >= 0.5 are requests
  for help by their label, and most of the others are calls for donations or volunteers and words of
  support, which the dataset does not count as urgent.
  `siaga-eval queue-order` now reports this order beside the earlier one and oldest first, with the share of
  requests for help next to the share of urgent posts. In the same change, the LLM fills in fields for posts
  with s1 >= 0.5, no longer for all with s0 >= 0.5; what it may promote is unchanged.
