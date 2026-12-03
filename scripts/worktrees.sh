#!/usr/bin/env bash
# Creates one git worktree per parallel work stream next to this repository:
#
#   ../siaga-s1  s1-server     ../siaga-s4  s4-console
#   ../siaga-s2  s2-core       ../siaga-s5  s5-landing
#   ../siaga-s3  s3-ml         ../siaga-s6  s6-devops
#
# Usage: scripts/worktrees.sh [base]
# New branches start at base (default: origin/main after a fetch, else main), which must already
# hold the contracts. Existing worktrees and branches are reused, never reset. Nothing is pushed.
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
parent="$(dirname "$root")"

base="${1:-}"
if [[ -z "$base" ]]; then
  git -C "$root" fetch --quiet origin main 2>/dev/null || echo "note: could not fetch origin/main; using local refs" >&2
  if git -C "$root" rev-parse --verify --quiet origin/main >/dev/null; then base=origin/main; else base=main; fi
fi
if ! git -C "$root" cat-file -e "$base:contracts/schema-map.json" 2>/dev/null; then
  echo "error: $base does not contain contracts/schema-map.json; merge the bootstrap branch first or pass a base that has it" >&2
  exit 1
fi

streams=(s1:s1-server s2:s2-core s3:s3-ml s4:s4-console s5:s5-landing s6:s6-devops)
for stream in "${streams[@]}"; do
  name="${stream%%:*}"
  branch="${stream#*:}"
  dir="$parent/siaga-$name"
  if [[ -e "$dir" ]]; then
    echo "keep  $dir (already exists)"
  elif git -C "$root" show-ref --verify --quiet "refs/heads/$branch"; then
    git -C "$root" worktree add --quiet "$dir" "$branch"
    echo "add   $dir on existing branch $branch"
  else
    git -C "$root" worktree add --quiet -b "$branch" "$dir" "$base"
    echo "add   $dir on new branch $branch from $base"
  fi
done

git -C "$root" worktree list
