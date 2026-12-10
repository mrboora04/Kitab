#!/usr/bin/env bash
# Runs Kitab's browser tests: serves the app's pages, runs each test in Chromium (Playwright), prints a summary.
#   tests/run.sh            all tests
#   tests/run.sh v51 v55    only these
# Needs: Node, Python 3, Playwright with Chromium, and kitab-sources checked out next to this repo (or KITAB_SOURCES).
cd "$(dirname "$0")"
PORT=${KITAB_PORT:-8773}
mkdir -p shots
python3 -m http.server "$PORT" --directory ../assets >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1
if [ $# -gt 0 ]; then FILES=$(for a in "$@"; do ls ${a}*.js; done); else FILES=$(ls v*.js); fi
pass=0; fail=0; failed=()
for f in $FILES; do
  out=$(timeout 180 node "$f" 2>&1); code=$?
  bad=$(printf '%s\n' "$out" | grep -c '^FAIL')
  if [ $code -eq 0 ] && [ "$bad" -eq 0 ]; then pass=$((pass + 1)); echo "ok    $f"
  else fail=$((fail + 1)); failed+=("$f"); echo "FAIL  $f"; printf '%s\n' "$out" | grep -v '^PASS' | sed 's/^/      /' | head -12; fi
done
echo; echo "$pass passed, $fail failed${failed:+: ${failed[*]}}"
[ $fail -eq 0 ]
