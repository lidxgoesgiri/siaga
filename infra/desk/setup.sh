#!/bin/sh
# Lets a person sign in, or gives them a new password. The first run also writes .env with fresh
# secrets, for the address in SIAGA_SITE:
#   SIAGA_SITE=siaga.example.org ./setup.sh dewi
# A name that starts with "watch-" can look, but not act.
set -eu
cd "$(dirname "$0")"
umask 077

name=${1:-}
case $name in
  '' | *[!A-Za-z0-9._@-]*)
    echo "usage: ./setup.sh <name>   (letters, digits and . _ @ - only)" >&2
    exit 2
    ;;
esac

if [ -t 0 ]; then
  printf 'Password for %s, at least 12 characters: ' "$name" >&2
  trap 'stty echo' EXIT
  stty -echo
fi
IFS= read -r password
if [ -t 0 ]; then echo >&2; fi
if [ "${#password}" -lt 12 ]; then
  echo "The password needs at least 12 characters." >&2
  exit 2
fi

secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
if [ ! -f .env ]; then
  cat > .env <<ENV
# The address people open. A public name gets its certificate by itself.
SIAGA_SITE=${SIAGA_SITE:-localhost}
SIAGA_DB_PASSWORD=$(secret)
SIAGA_INGEST_TOKEN=$(secret)
SIAGA_DEDUP_KEY=$(secret)
ENV
fi

hash=$(printf '%s\n' "$password" | docker run --rm -i caddy:2-alpine caddy hash-password)
touch users
awk -v name="$name" '$1 != name' users > users.new
echo "$name $hash" >> users.new
mv users.new users
echo "$name can sign in after: docker compose up -d --build && docker compose restart web" >&2
