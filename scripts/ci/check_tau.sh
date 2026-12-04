#!/usr/bin/env bash
# Recomputed thresholds must equal the committed calibration files exactly.
#
# Runs `uv run siaga-eval check` in ml/: S3's command that recomputes tau from the committed
# calibration scores and exits non-zero on any difference from data/calibration/*.json.
# Without calibration files there is nothing to check yet: the script says so and passes.
# With calibration files but without the command, it fails: committed thresholds must be checked.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"

shopt -s nullglob
files=("$root"/data/calibration/*.json)
if (( ${#files[@]} == 0 )); then
  echo "::warning::no calibration files in data/calibration/; tau recomputation not checked yet"
  exit 0
fi
if ! grep -q '^siaga-eval *=' "$root/ml/pyproject.toml"; then
  echo "::error::data/calibration/ has ${#files[@]} file(s) but ml/ has no siaga-eval command"
  exit 1
fi
cd "$root/ml"
# Recomputes every tau from data/calibration-scores/ and fails on any difference (S3's check).
uv run siaga-eval check
