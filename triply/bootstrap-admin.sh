#!/usr/bin/env bash
# Creates the single service user on a fresh Triply Links instance and prints its API key ONCE.
# Usage: triply/bootstrap-admin.sh <base-url> <email> <password>
# Works only while the instance has no users (Kutt refuses create-admin afterwards); re-runs just log in
# and rotate the API key, which invalidates the key the backend holds. Store the key in Infisical as KUTT_API_KEY.
set -euo pipefail
BASE=${1:?base url, e.g. https://go.triply.co}; EMAIL=${2:?email}; PASS=${3:?password}
BASE=${BASE%/}
json() { python3 -c 'import sys,json; d=json.load(sys.stdin); print(d.get(sys.argv[1],""))' "$1"; }
body=$(curl -sS -X POST "$BASE/api/auth/create-admin" -H 'Content-Type: application/json' -H 'Accept: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" -w '\n%{http_code}')
code=${body##*$'\n'}; body=${body%$'\n'*}
if [ "$code" = "201" ]; then echo "admin created: $EMAIL"; else echo "create-admin answered $code (a user already exists?): $(echo "$body" | head -c 200)"; fi
token=$(curl -sS -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -H 'Accept: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" | json token)
[ -n "$token" ] || { echo "login failed" >&2; exit 1; }
curl -sS -o /dev/null -X POST "$BASE/api/auth/apikey" -H "Authorization: Bearer $token" -H 'Accept: application/json'
apikey=$(curl -sS "$BASE/api/v2/users" -H "Authorization: Bearer $token" -H 'Accept: application/json' | json apikey)
[ -n "$apikey" ] || { echo "no API key returned" >&2; exit 1; }
echo
echo "KUTT_API_URL=$BASE"
echo "KUTT_API_KEY=$apikey"
echo
echo "Store both in Infisical for this environment now; this key is not shown again."
