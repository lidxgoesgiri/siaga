#!/usr/bin/env bash
# One uptime check: GET <api>/healthz and the landing page, each with a 60 s limit (the free
# instance may be waking up). Prints one JSON line and appends a row to the GitHub job summary
# when there is one. Exits 1 when either check fails.
#
# Usage: SIAGA_API_URL=... SIAGA_WEB_URL=... scripts/uptime-check.sh [--window <from> <to>]
# With --window (ISO 8601 times), outside that window it prints nothing and exits 0.
set -euo pipefail

if [[ "${1:-}" == --window ]]; then
  from="$(date -d "$2" +%s)" to="$(date -d "$3" +%s)" now="$(date +%s)"
  if (( now < from || now >= to )); then
    echo "outside the monitoring window ($2 to $3)" >&2
    exit 0
  fi
fi
api="${SIAGA_API_URL:-}" web="${SIAGA_WEB_URL:-}"
if [[ -z "$api" || -z "$web" ]]; then
  echo "SIAGA_API_URL and SIAGA_WEB_URL must be set" >&2
  exit 1
fi

probe() { # url -> "<http status> <seconds>", status 000 when unreachable
  curl -sS -o /dev/null --max-time 60 -w '%{http_code} %{time_total}\n' "$1" 2>/dev/null || echo "000 60"
}
read -r api_code api_s < <(probe "${api%/}/healthz")
read -r web_code web_s < <(probe "${web%/}/")
api_up=false web_up=false
[[ "$api_code" == 200 ]] && api_up=true
[[ "$web_code" == 200 ]] && web_up=true

printf '{"at":"%s","api":{"up":%s,"status":%s,"seconds":%s},"web":{"up":%s,"status":%s,"seconds":%s}}\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$api_up" "$((10#$api_code))" "$api_s" "$web_up" "$((10#$web_code))" "$web_s"

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "| check | up | HTTP | seconds |"
    echo "|---|---|---|---|"
    echo "| API /healthz | $api_up | $api_code | $api_s |"
    echo "| landing | $web_up | $web_code | $web_s |"
  } >> "$GITHUB_STEP_SUMMARY"
fi
$api_up && $web_up
