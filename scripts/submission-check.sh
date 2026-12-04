#!/usr/bin/env bash
# Submission check: fails while anything the submission needs is missing.
#
#   scripts/submission-check.sh
#   SIAGA_API_URL=https://... SIAGA_WEB_URL=https://... scripts/submission-check.sh
#
# Checks, from the repository root:
#   1. no OWNER-TODO(...) placeholder is left in a tracked file (docs/submission/CHECKLIST.md,
#      the build logs and this script only mention the marker);
#   2. the demo video link is set (LINKS.video in frontend/src/landing/links.ts), and the
#      landing footer names the team instead of "Team Siaga";
#   3. every data file passes the production contract check (no fixtures);
#   4. README.md and eval/results/README_TABLES.md equal what the result files produce;
#   5. every number in the Devpost text and the video script appears in the README;
#   6. with SIAGA_API_URL and SIAGA_WEB_URL: /healthz answers "ok" (waits up to 3 minutes for a
#      sleeping free instance) and the landing loads.
# Every check runs; the exit code is 1 if any failed.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

failed=0
pass() { printf 'ok    %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; failed=1; }
indent() { while IFS= read -r line; do printf '        %s\n' "$line"; done; }

# 1. Placeholders.
todo=$(git grep -n 'OWNER-TODO(' -- . \
  ':!docs/submission/CHECKLIST.md' ':!scripts/submission-check.sh' \
  ':!docs/build-log/' ':!docs/BUILD_LOG.md' || true)
if [[ -z "$todo" ]]; then
  pass "no OWNER-TODO placeholders"
else
  fail "OWNER-TODO placeholders left ($(wc -l <<<"$todo") lines):"
  indent <<<"$todo"
fi

# 2. Video link and team names.
if grep -Eq "video: *null" frontend/src/landing/links.ts; then
  fail "LINKS.video is null in frontend/src/landing/links.ts"
else
  pass "LINKS.video is set"
fi
if grep -q "Team Siaga" frontend/src/landing/sections/Footer.tsx; then
  fail "the landing footer still says \"Team Siaga\" (frontend/src/landing/sections/Footer.tsx)"
else
  pass "the landing footer names the team"
fi

# 3. Data files against their schemas, fixtures refused.
if out=$(uv run --quiet contracts/tools/validate.py --production 2>&1); then
  pass "contracts: validate.py --production"
else
  fail "contracts: validate.py --production"
  tail -n 20 <<<"$out" | indent
fi

# 4. README tables.
if out=$(cd ml && uv run --quiet siaga-eval tables --check 2>&1); then
  pass "README tables match the result files"
else
  fail "README tables differ from the result files"
  indent <<<"$out"
fi

# 5. Numbers in the Devpost text and the video script.
if out=$(python3 - <<'EOF'
import re, sys
from pathlib import Path
readme = Path("README.md").read_text(encoding="utf-8") + Path("eval/results/README_TABLES.md").read_text(encoding="utf-8")
missing = []
for name in ("docs/submission/devpost.md", "docs/submission/video-script.md"):
    text = Path(name).read_text(encoding="utf-8")
    found = re.findall(r"\b\d{1,3}(?:,\d{3})+\b|\b\d+\.\d+%|\b\d+ of 1[89]\b|\b\d+\.\d+(?= ms| milli)", text)
    for num in sorted(set(found)):
        if num not in readme:
            missing.append(f"{name}: {num}")
print("\n".join(missing))
sys.exit(1 if missing else 0)
EOF
); then
  pass "numbers in devpost.md and video-script.md are in the README"
else
  fail "numbers in the submission text that the README does not have:"
  indent <<<"$out"
fi

# 6. The deployment.
if [[ -n "${SIAGA_API_URL:-}" && -n "${SIAGA_WEB_URL:-}" ]]; then
  if scripts/wait-healthz.sh "$SIAGA_API_URL" 180 >/dev/null 2>&1 &&
    curl -fsS --max-time 15 "${SIAGA_API_URL%/}/healthz" | grep -q '"status":"ok"'; then
    pass "API /healthz ok ($SIAGA_API_URL)"
  else
    fail "API /healthz did not answer ok ($SIAGA_API_URL)"
  fi
  if curl -fsS --max-time 30 "$SIAGA_WEB_URL" | grep -qi '<title>[^<]*siaga'; then
    pass "landing loads ($SIAGA_WEB_URL)"
  else
    fail "landing did not load, or has no Siaga title ($SIAGA_WEB_URL)"
  fi
else
  printf 'skip  deployment: set SIAGA_API_URL and SIAGA_WEB_URL to check /healthz and the landing\n'
fi

if (( failed )); then
  echo "Submission check: not ready."
  exit 1
fi
echo "Submission check: ready."
