# Contracts

The interfaces every part of Siaga is built against. They were fixed before any implementation,
so the server, the core logic, the ML pipeline and the two screens can be built in parallel.

| Path | What it is |
| --- | --- |
| `openapi.yaml` | HTTP API (OpenAPI 3.1). Bodies are the JSON Schemas below. |
| `asyncapi.yaml` | The 11 server-sent events of `GET /v1/runs/{run_id}/stream` (AsyncAPI 3.0). |
| `schemas/` | JSON Schema 2020-12, one file per type: `common`, `data/`, `shared/`, `sse/`, `api/`. |
| `schema-map.json` | Which schema every committed data file must satisfy, by path. |
| `fixtures/` | Synthetic examples of every contract, each marked `"fixture": true`. |
| `tools/validate.py` | Validates data files against `schema-map.json`, plus invariants a schema cannot express. |
| `tools/make_fixtures.py` | Regenerates `fixtures/` from one seeded simulation (standard library only). |
| `redocly.yaml` | Lint settings for `openapi.yaml`. |

The Rust types live in `backend/crates/contract` and the TypeScript types in
`frontend/src/contract`; both are checked against the fixtures in their test suites.

## Commands

Run from the repo root.

```bash
uv run contracts/tools/validate.py                 # every file in schema-map.json roots
uv run contracts/tools/validate.py --production    # also refuse fixtures and -dirty commits
uv run contracts/tools/validate.py data/stats/x.json
uv run contracts/tools/make_fixtures.py --check    # fail when fixtures/ is stale
```

```bash
cd contracts && npx --yes @redocly/cli@2.87.0 lint openapi.yaml
npx --yes @asyncapi/cli@6.3.1 validate contracts/asyncapi.yaml
```

## Conventions

- Field names are `snake_case`. Every object sets `additionalProperties: false`.
- Nullable fields are required and hold `null`; optional fields exist only in request bodies, and for
  what older recordings lack (`agents`, `corrections`, `distress_word`, `reading`, `report_key`,
  `team_keys`).
- Ids minted by the server are UUIDv7 strings. Tweet ids are decimal strings, never numbers.
- Times are RFC 3339 in UTC. `t` fields are seconds since the event's first message.
- Every data or result file starts with `commit`, `generated_at` and `fixture`. A `-dirty` commit
  or `"fixture": true` fails `--production`, which CI runs on `data/`, `eval/`,
  `frontend/public/data/` and `loadtest/results/`.
- Scores: `s0` is the sum of the three P0 class probabilities, `s1` the probability of
  `requests_or_urgent_needs`, so `s1 <= s0`. The gate value is `g = max(s0/tau0, s1/tau1)` over the
  guarantees that are certifiable at the run's alpha; a message passes when `g >= 1`.
- Thresholds come from a one-sided Clopper-Pearson scan at `delta / 2` per score. An entry that
  cannot be certified has `tau`, `k`, `ucb` and `read_share` set to `null` and a `reason`.

## Fixtures

`tools/make_fixtures.py` simulates four synthetic events plus a lockbox, a small classifier and
the calibration, then derives every fixture from that one simulation, so the files agree:

- `data/model.json` is a valid classifier file. Only its first 8 embedding dimensions carry weight,
  so `data/golden-scores.json` can be recomputed from `embedding_head` alone.
- `data/calibration.json` holds real Clopper-Pearson thresholds for the synthetic scores of the
  hurricane event's model.
- `data/replay.json` is the hurricane event; `event-stats.json`, `hero-sample.json` and the mock
  stream are drawn from it. Tweet ids encode the message times, as real ids do.
- `api/events.json` covers every state of the dial: at 2% the earthquake's model certifies only
  the combined guarantee, and the flood's 2% stop is not selectable at all.
- `sse/mock-run.ndjson` is a recording: a header line, then envelopes with `at_ms`. It covers every
  event but `guardrail.tightened` and `message.answered`, which have files of their own in `api/`:
  an LLM promotion, audit samples, three dispatcher actions, drafts of the incident agents (one sent
  back by the check, one by rules), "simulate LLM down", an alpha change to 10% and the final stop.
  `api/drafts.json` also has a draft that the reviewer still objects to.
- `api/*.json` wrap example request and response bodies: `{"schema": ..., "examples": [...]}`.
- `data/phone-mask-cases.json` is the masking specification shared by Python and Rust.
- `api/run-audit.txt` is the one file that the tool does not make: the sealed log of a small run, as
  a local server gave it out.

None of these numbers describe Siaga's real performance. The UI, README and submission only show
numbers from committed result files (evaluation and load tests).

## Phone masking

A candidate is a leftmost-first, non-overlapping match of `\+?\(?[0-9][0-9 ().-]*[0-9]` (ASCII
digits; the only separators are space, dot, hyphen and parentheses). It becomes `[phone]` when it
has at least 9 digits and neither neighbouring character is an ASCII letter, digit or underscore.
The regex needs no look-around, so Python `re` and the Rust `regex` crate find the same matches.
Every case in `fixtures/data/phone-mask-cases.json` must pass in both languages.

## Changing a contract

The contracts are frozen. A change needs a reason in its commit message and goes through these
steps in one commit:

1. Edit `schemas/` (and `openapi.yaml` or `asyncapi.yaml` if a route or event changes).
2. Update `tools/make_fixtures.py` if needed, then `uv run contracts/tools/make_fixtures.py`.
3. `cd frontend && pnpm gen:contract` to regenerate the TypeScript types.
4. Update the Rust types in `backend/crates/contract/src/` and run `cargo test -p siaga-contract`.
5. Run `uv run contracts/tools/validate.py`, `pnpm test` and the two linters above.

Additive changes (a new optional request field, a new endpoint) are safe. Renaming or removing a
field, or adding a required one, breaks the other parts: say so in the commit message.
