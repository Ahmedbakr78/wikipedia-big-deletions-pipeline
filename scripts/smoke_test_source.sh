#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# Smoke-test the live source before committing to it (10-minute rule).
#
#   ./smoke_test_source.sh
#   ./smoke_test_source.sh "https://en.wikipedia.org/w/api.php?..."
#
# Prints the HTTP status, the number of recent-change records and how many
# would trigger each alert rule -- using the same rules as the pipeline.
set -euo pipefail

URL="${1:-https://en.wikipedia.org/w/api.php?action=query&list=recentchanges&rcprop=title%7Cids%7Csizes%7Ctimestamp%7Cuser&rclimit=500&rcnamespace=0&format=json}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$(mktemp)"

status="$(curl -sS -m 30 -A 'WikiDeletionsPipeline/1.0 (course project; privacy-first)' \
  -o "$OUT" -w '%{http_code}' "$URL")"
echo "HTTP $status  ($(wc -c < "$OUT") bytes)"

if [[ "$status" != "200" ]]; then
  echo "source did not answer 200 -- use the saved fallback instead" >&2
  exit 1
fi

PYTHONPATH="$HERE/../spark" python3 - "$OUT" <<'PY'
import json, sys
import wiki_deletions_lib as rules

payload = json.load(open(sys.argv[1]))
records = payload.get("query", {}).get("recentchanges", [])
agg = rules.aggregate(records)
print(f"records: {agg['total']}  kept: {agg['kept']}  dropped: {agg['dropped']}  malformed: {agg['malformed']}")
print(f"reasons: {agg['reasons'] or '{}'}")
for window in agg["windows"]:
    print(f"  window {window['window_start']}  alerts={window['deletions']}  removed={window['bytes_removed']} B")
PY

rm -f "$OUT"
