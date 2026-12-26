#!/usr/bin/env bash
# The README names the test that holds each of its promises. Fails when one of them is no longer in
# the file it links to.
set -euo pipefail
cd "$(dirname "$0")/../.."

n=0
# shellcheck disable=SC2016 # the backquotes are Markdown
while read -r name file; do
  if ! grep -qF "fn $name(" "$file"; then
    echo "::error file=README.md::$file has no test $name"
    exit 1
  fi
  n=$((n + 1))
done < <(sed -nE 's/^.* \| \[`([a-z0-9_]+)`\]\(([^)]+\.rs)\) \|$/\1 \2/p' README.md)
if ((n == 0)); then
  echo "::error file=README.md::no test is named"
  exit 1
fi
echo "$n tests named in README.md exist"
