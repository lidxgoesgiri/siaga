#!/usr/bin/env bash
# Load tests against POST /v1/messages with oha, as in the evaluation plan:
#
#   steady             50 messages/s for 5 minutes
#   spike_10x          500 messages/s for 60 seconds
#   spike_10x_llm_off  the same spike with the run's LLM set to simulated_down
#
# Usage: loadtest/run.sh [steady|spike_10x|spike_10x_llm_off|all]
#
# Environment:
#   SIAGA_API_URL       server origin (default http://localhost:8080)
#   SIAGA_INGEST_TOKEN  ingest token of that server (required; never printed)
#   LOADTEST_TARGET     local (default) or render
#   LOADTEST_EVENT      event to create the run for (default: the first one of GET /v1/events)
#   LOADTEST_MACHINE    JSON machine object of the server, required for render
#                       (the server's instance cannot be measured from here)
#   LOADTEST_PROVIDER   provider and plan of this machine for a local run (default: none)
#   DATABASE_URL        the server's database; with psql installed, decisions stored, the
#                       maximum queue depth and the drain time are measured, otherwise null
#   LOADTEST_QUEUE_SQL, LOADTEST_DECISIONS_SQL, LOADTEST_MESSAGES_SQL
#                       override the counting queries (:run_id is replaced by the run id)
#   LOADTEST_OUT        output folder (default loadtest/results)
#
# Each scenario writes <out>/<scenario>.json (render_<scenario>.json for Render), validated by contracts/schemas/data/loadtest.schema.json.
# Commit only results from real runs on a clean work tree; summarize.py marks dirty trees.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
api="${SIAGA_API_URL:-http://localhost:8080}"
api="${api%/}"
target="${LOADTEST_TARGET:-local}"
out="${LOADTEST_OUT:-$root/loadtest/results}"
file_prefix=""
[[ "$target" != render ]] || file_prefix="render_"
queue_sql="${LOADTEST_QUEUE_SQL:-select count(*) from jobs where status in ('queued', 'running')}"
decisions_sql="${LOADTEST_DECISIONS_SQL:-select count(*) from decisions d join messages m on m.id = d.message_id where m.run_id = ':run_id'}"
# oha -Z picks body lines at random, so repeats happen; the server stores each message once.
messages_sql="${LOADTEST_MESSAGES_SQL:-select count(*) from messages where run_id = ':run_id'}"

die() { echo "loadtest: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null || die "$1 is not installed${2:+ ($2)}"; }
need oha "cargo install oha --locked"
need curl
need jq
need python3
[[ -n "${SIAGA_INGEST_TOKEN:-}" ]] || die "set SIAGA_INGEST_TOKEN to the server's ingest token"
if [[ "$target" == render && -z "${LOADTEST_MACHINE:-}" ]]; then
  die "LOADTEST_TARGET=render needs LOADTEST_MACHINE, the JSON machine object of the instance"
fi

db=false
if [[ -n "${DATABASE_URL:-}" ]] && command -v psql >/dev/null; then db=true; fi
sql() { psql "$DATABASE_URL" -tAqX -c "${1//:run_id/$2}"; }

work="$(mktemp -d)"
trap 'rm -rf "$work"; [[ -z "${sampler:-}" ]] || kill "$sampler" 2>/dev/null || true' EXIT

"$root/scripts/wait-healthz.sh" "$api" 180

create_run() {
  local event="${LOADTEST_EVENT:-}"
  if [[ -z "$event" ]]; then
    event="$(curl -fsS "$api/v1/events" | jq -r '.events[0].id')"
    [[ -n "$event" && "$event" != null ]] || die "GET /v1/events returned no event"
  fi
  curl -fsS -X POST "$api/v1/runs" -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg e "$event" '{event: $e, speed: 1, alpha: 0.05, start_paused: true}')" \
    | jq -r '.id'
}

scenario() {
  local name="$1" rps="$2" seconds="$3" llm="$4" description="$5"
  echo "== $name: $rps messages/s for ${seconds}s, LLM $llm"
  local run_id
  run_id="$(create_run)"
  [[ -n "$run_id" && "$run_id" != null ]] || die "POST /v1/runs did not return a run id"
  if [[ "$llm" == off ]]; then
    curl -fsS -o /dev/null -X PUT "$api/v1/runs/$run_id/llm" \
      -H 'Content-Type: application/json' -d '{"mode":"simulated_down"}'
  fi

  # oha -Z picks a line at random for every request, so lines repeat: with as many lines as
  # requests about 37% of the requests would resend a body the server has already stored. Ten lines
  # per request keep that near 5% (1 - 10 * (1 - e^-0.1)); the result file counts the distinct
  # messages stored, so the share is reported either way.
  local count=$(( rps * seconds * 10 + 100 ))
  python3 "$here/bodies.py" --run-id "$run_id" --count "$count" --out "$work/bodies.ndjson"

  local qmax_file="$work/qmax"
  echo 0 > "$qmax_file"
  if $db; then
    ( while true; do
        d="$(sql "$queue_sql" "$run_id" 2>/dev/null || echo 0)"
        (( d > $(cat "$qmax_file") )) && echo "$d" > "$qmax_file"
        sleep 0.5
      done ) &
    sampler=$!
  fi

  oha --no-tui --output-format json -m POST -T application/json \
    -H "Authorization: Bearer $SIAGA_INGEST_TOKEN" \
    -Z "$work/bodies.ndjson" -q "$rps" -z "${seconds}s" -w --latency-correction \
    "$api/v1/messages" > "$work/oha.json"

  local decisions=null messages=null qmax=null drain=null
  if $db; then
    local end limit
    end=$(date +%s.%N)
    limit=$(( $(date +%s) + 900 ))
    while (( $(sql "$queue_sql" "$run_id") > 0 )); do
      (( $(date +%s) < limit )) || { echo "queue did not drain within 15 minutes" >&2; break; }
      sleep 0.5
    done
    drain="$(python3 -c "import time; print(round(time.time() - $end, 2))")"
    kill "$sampler" 2>/dev/null || true
    sampler=""
    qmax="$(cat "$qmax_file")"
    decisions="$(sql "$decisions_sql" "$run_id")"
    messages="$(sql "$messages_sql" "$run_id")"
  fi

  local machine_args=()
  if [[ -n "${LOADTEST_MACHINE:-}" ]]; then machine_args=(--machine-json "$LOADTEST_MACHINE")
  elif [[ -n "${LOADTEST_PROVIDER:-}" ]]; then machine_args=(--provider "$LOADTEST_PROVIDER"); fi

  python3 "$here/summarize.py" --oha "$work/oha.json" --scenario "$name" \
    --description "$description" --target "$target" --llm "$llm" \
    --requested-rps "$rps" --duration-s "$seconds" \
    --decisions-stored "$decisions" --messages-stored "$messages" --queue-depth-max "$qmax" --drain-s "$drain" \
    "${machine_args[@]}" --out "$out/$file_prefix$name.json"
  curl -fsS -o /dev/null -X POST "$api/v1/runs/$run_id/stop" || true
}

case "${1:-all}" in
  steady) scenario steady 50 300 on "Steady load: 50 messages/s for 5 minutes, LLM on." ;;
  spike_10x) scenario spike_10x 500 60 on "Spike: 10x the steady rate (500 messages/s) for 60 seconds, LLM on." ;;
  spike_10x_llm_off) scenario spike_10x_llm_off 500 60 off "Spike: 500 messages/s for 60 seconds with the LLM simulated down." ;;
  all)
    "$0" steady
    "$0" spike_10x
    "$0" spike_10x_llm_off
    ;;
  *) die "unknown scenario: $1 (steady, spike_10x, spike_10x_llm_off or all)" ;;
esac
