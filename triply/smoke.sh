#!/usr/bin/env bash
# Creates a test link, verifies the 302, deletes it. Mirrors the TR-1229 acceptance criteria.
# Usage: triply/smoke.sh <base-url> <api-key> <target-url> [customurl]
set -euo pipefail
BASE=${1%/}; KEY=${2:?api key}; TARGET=${3:?target url}; CODE=${4:-TEST01}
json() { python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get(sys.argv[1],""))' "$1"; }
health=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/v2/health"); echo "health: $health"
created=$(curl -sS -X POST "$BASE/api/v2/links" -H "X-API-KEY: $KEY" -H 'Content-Type: application/json' \
  -d "{\"target\":\"$TARGET\",\"customurl\":\"$CODE\",\"description\":\"triply smoke\"}")
id=$(echo "$created" | json id); link=$(echo "$created" | json link)
[ -n "$id" ] || { echo "create failed: $created" >&2; exit 1; }
echo "created $link -> $TARGET"
loc=$(curl -sS -o /dev/null -D - "$link" | awk 'BEGIN{IGNORECASE=1} /^location:/{print $2}' | tr -d '\r')
status=$(curl -sS -o /dev/null -w '%{http_code}' "$link")
echo "GET $link -> $status $loc"
curl -sS -o /dev/null -X DELETE "$BASE/api/v2/links/$id" -H "X-API-KEY: $KEY" && echo "deleted $CODE"
[ "$status" = "302" ] && [ "$loc" = "$TARGET" ] && echo "SMOKE OK" || { echo "SMOKE FAILED" >&2; exit 1; }
