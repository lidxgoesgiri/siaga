#!/usr/bin/env bash
# Checks a desk's own server from outside: what asks for a sign-in, what is open, and whose name an
# action carries. It starts a run of its own and ends it again.
#   SIAGA_PASSWORD='…' ./check.sh https://siaga.example.org dewi
# With SIAGA_WATCH_PASSWORD it also checks that the name watch-wall can look, but not act.
set -euo pipefail

usage="usage: SIAGA_PASSWORD=... ./check.sh <address> <name>"
site=${1:?$usage}
name=${2:?$usage}
me=(-u "$name:${SIAGA_PASSWORD:?$usage}")
json=(-H 'Content-Type: application/json')
body=$(mktemp)
trap 'rm -f "$body"' EXIT
failed=0

# expect <status> <what> <path> [curl options]
expect() {
  local want=$1 what=$2 path=$3 got
  shift 3
  got=$(curl -sS -o "$body" -w '%{http_code}' "$@" "${site%/}$path") || got="no answer"
  if [[ $got == "$want" ]]; then
    echo "ok    $what"
  else
    echo "FAIL  $what: $got, not $want"
    failed=1
  fi
}
# The first value of a field in the last answer.
field() { grep -o "\"$1\":\"[^\"]*\"" "$body" | head -n 1 | cut -d '"' -f 4 || true; }

echo "Without a sign-in"
expect 401 "the console asks for one" /console
expect 401 "reading the API asks for one" /v1/events
expect 401 "acting on the API asks for one" /v1/runs "${json[@]}" -d '{"event":"own_messages"}'
expect 401 "the MCP server asks for one" /mcp "${json[@]}" -d '{}'
expect 200 "the page of a report link is open" /report/00000000-0000-4000-8000-000000000000
expect 200 "the page of a team is open" /team/00000000-0000-4000-8000-000000000000
expect 404 "a team's page needs the key of its link" /v1/teams/00000000-0000-4000-8000-000000000000
expect 200 "the health check is open" /healthz
expect 401 "messages of a program need the token" /v1/messages -H 'Authorization: Bearer wrong' "${json[@]}" -d '{}'

echo "As $name"
expect 200 "the console opens" /console "${me[@]}"
expect 403 "another website cannot use the sign-in" /v1/events "${me[@]}" -H 'Sec-Fetch-Site: cross-site'
expect 201 "a run starts" /v1/runs "${me[@]}" "${json[@]}" -d '{"event":"own_messages"}'
run=$(field id)
key=$(field report_key)
team=$(field sar)
expect 204 "a report from the field needs no sign-in" "/v1/reports/$key" "${json[@]}" \
  -d '{"text":"Two people trapped on the roof, the water is rising, please send help"}'
expect 404 "an answer to a report needs no sign-in, only the report it belongs to" \
  "/v1/reports/$key/00000000-0000-4000-8000-000000000000" "${json[@]}" -d '{"text":"Kochi"}'
for _ in {1..30}; do
  curl -sS -o "$body" "${me[@]}" "${site%/}/v1/runs/$run/queue"
  card=$(field id)
  [[ -n $card ]] && break
  sleep 1
done
expect 201 "a card can be acknowledged" "/v1/messages/$card/actions" "${me[@]}" "${json[@]}" \
  -H "Idempotency-Key: check-$run" -H 'X-Siaga-User: somebody-else' -d '{"action":"acknowledge"}'
if [[ $(field by) == "$name" ]]; then
  echo "ok    the action carries the name of the sign-in, not the one the request claims"
else
  echo "FAIL  the action carries the name '$(field by)', not '$name'"
  failed=1
fi

expect 201 "a card can be given to a team" "/v1/messages/$card/actions" "${me[@]}" "${json[@]}" \
  -H "Idempotency-Key: team-$run" -d '{"action":"assign","role":"sar"}'
expect 200 "the team reads it without a sign-in" "/v1/teams/$team"
expect 204 "the team takes it without a sign-in" "/v1/teams/$team/assignments/$(field id)" "${json[@]}" \
  -d '{"state":"taken"}'

if [[ -n ${SIAGA_WATCH_PASSWORD:-} ]]; then
  watcher=(-u "watch-wall:$SIAGA_WATCH_PASSWORD")
  echo "As watch-wall"
  expect 200 "the queue can be read" "/v1/runs/$run/queue" "${watcher[@]}"
  expect 403 "a card cannot be acted on" "/v1/messages/$card/actions" "${watcher[@]}" "${json[@]}" \
    -H "Idempotency-Key: watch-$run" -d '{"action":"acknowledge"}'
  expect 200 "the run can be read" "/v1/runs/$run" "${watcher[@]}"
  if [[ -z $(field sar) ]]; then
    echo "ok    the run comes without the keys of the teams, whose pages can answer"
  else
    echo "FAIL  the run comes with the keys of the teams, whose pages can answer"
    failed=1
  fi
fi

expect 200 "the run ends" "/v1/runs/$run/stop" "${me[@]}" -X POST
exit "$failed"
