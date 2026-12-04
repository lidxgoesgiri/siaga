#!/usr/bin/env bash
# Waits until <base>/healthz answers 200, for at most <seconds> (default 180). Render's free web
# service sleeps when idle and takes about a minute to wake, so callers pass a generous limit.
# Usage: scripts/wait-healthz.sh <base-url> [seconds]
set -euo pipefail
base="${1:?usage: wait-healthz.sh <base-url> [seconds]}"
limit="${2:-180}"
start=$(date +%s)
while true; do
  if curl -fsS -o /dev/null --max-time 10 "${base%/}/healthz"; then
    echo "healthz ok after $(( $(date +%s) - start ))s"
    exit 0
  fi
  if (( $(date +%s) - start >= limit )); then
    echo "healthz did not answer within ${limit}s: ${base%/}/healthz" >&2
    exit 1
  fi
  sleep 3
done
