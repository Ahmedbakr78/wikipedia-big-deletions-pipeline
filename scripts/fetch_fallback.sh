#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# Save a live API response as the project fallback, with user handles
# replaced by salted pseudonyms (privacy rule: the salt is not stored).
#
#   ./fetch_fallback.sh [output.json] [pages] [normal_sample] [min_keep_bytes] [start]
#
# pages          how many 500-record API pages to walk (default 30 -> 15 000)
# normal_sample  how many non-alert records to keep (default 5000)
# min_keep_bytes keep every edit that removed at least this many bytes, even
#                when it is not a full alert (default 2000; 0 disables)
# start          walk backwards from this ISO timestamp instead of "now"
#                (use the oldest saved record to collect only new data)
#
# The API is polled serially with a descriptive User-Agent and one second
# between requests. Every alert-worthy edit is kept; near-miss removals and
# normal edits are sampled so the file stays representative.
set -euo pipefail

OUT="${1:-data/fallback_recentchanges.json}"
PAGES="${2:-30}"
NORMAL_SAMPLE="${3:-5000}"
MIN_KEEP="${4:-2000}"
RCSTART="${5:-}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
URL='https://en.wikipedia.org/w/api.php?action=query&list=recentchanges&rcprop=title%7Cids%7Csizes%7Ctimestamp%7Cuser&rclimit=500&rcnamespace=0&format=json'
# Never overwrite the committed data by accident: the expected counts and the
# tests are built from it.
if [ "$OUT" -ef "$ROOT/data/fallback_recentchanges.json" ] && [ "${FORCE:-0}" != 1 ]; then
  echo "refusing to overwrite $OUT -- give another output file, or set FORCE=1" >&2
  exit 1
fi
RAW="$(mktemp)"
BODY="$(mktemp)"

: > "$RAW"
DELAY="${PAGE_DELAY:-2}"   # seconds between API pages; grows on HTTP 429

fetch_page() { # $1 = url; patient retry that respects the API rate limit
  local code attempt wait
  for attempt in 1 2 3 4 5 6; do
    code="$(curl -sS -m 30 -A 'WikiDeletionsPipeline/1.0 (course project; privacy-first)' \
      -o "$BODY" -w '%{http_code}' "$1")" || code=000
    if [ "$code" = "200" ] && python3 -c '
import json, sys
try:
    data = json.load(open(sys.argv[1]))
except Exception:
    sys.exit(1)
sys.exit(1 if "error" in data else 0)' "$BODY" 2>/dev/null; then
      cat "$BODY"
      DELAY=$(( DELAY > 2 ? DELAY * 2 / 3 : 2 ))
      return 0
    fi
    if [ "$code" = "429" ] || [ "$code" = "503" ] || [ "$code" = "000" ]; then
      DELAY=$(( DELAY * 2 > 120 ? 120 : (DELAY * 2 < 5 ? 5 : DELAY * 2) ))
      wait="$DELAY"
    else
      wait=$(( attempt * 5 ))
    fi
    printf 'warn: HTTP %s -- waiting %ss (rate limit backoff)\n' "$code" "$wait" >&2
    sleep "$wait"
  done
  return 1
}

CONTINUE=""
for _ in $(seq 1 "$PAGES"); do
  PAGE_URL="$URL"
  if [ -n "$CONTINUE" ]; then
    PAGE_URL="$URL&rccontinue=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$CONTINUE")"
  elif [ -n "$RCSTART" ]; then
    PAGE_URL="$URL&rcstart=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1]))' "$RCSTART")"
  fi
  RESP="$(fetch_page "$PAGE_URL")" || { echo "warn: page failed after retries -- stopping" >&2; break; }
  printf '%s\n' "$RESP" >> "$RAW"
  CONTINUE="$(printf '%s' "$RESP" | python3 -c 'import json,sys
try:
    print(json.load(sys.stdin).get("continue", {}).get("rccontinue", ""))
except Exception:
    print("")')"
  [ -z "$CONTINUE" ] && break
  sleep "$DELAY"
done
rm -f "$BODY"

python3 - "$RAW" "$OUT" "$NORMAL_SAMPLE" "$ROOT" "$MIN_KEEP" <<'PY'
import datetime, hashlib, json, os, sys
from pathlib import Path

raw, out, normal_sample, root, min_keep = (
    sys.argv[1], sys.argv[2], int(sys.argv[3]), Path(sys.argv[4]), int(sys.argv[5]))
sys.path.insert(0, str(root / "spark"))
import wiki_deletions_lib as rules  # the shared alert rules

seen, records = set(), []
for line in Path(raw).read_text().splitlines():
    if not line.strip():
        continue
    try:
        page = json.loads(line)
    except json.JSONDecodeError:
        continue  # a page that failed after retries -- keep what we have
    for record in page.get("query", {}).get("recentchanges", []):
        key = record.get("rcid") or (record.get("title"), record.get("revid"))
        if key in seen:
            continue
        seen.add(key)
        records.append(record)

# Salted pseudonyms: stable inside this file, not reversible, salt not stored.
salt = os.urandom(16).hex()
names = {}

def pseudonym(user):
    if not user:
        return "anonymous"
    if user not in names:
        names[user] = "editor-" + hashlib.sha256((salt + user).encode()).hexdigest()[:6]
    return names[user]

kept, alerts, near_miss, normal = [], 0, 0, 0
for record in records:
    decision = rules.classify(record)
    oldlen = rules.as_int(record.get("oldlen"))
    newlen = rules.as_int(record.get("newlen"))
    removed = oldlen - newlen if oldlen is not None and newlen is not None else 0
    if decision.keep:
        alerts += 1
        kept.append(record)
    elif min_keep and removed >= min_keep:
        near_miss += 1
        kept.append(record)
    elif normal < normal_sample:
        normal += 1
        kept.append(record)

clean = [
    {
        "type": r.get("type"), "ns": r.get("ns"), "title": r.get("title"),
        "revid": r.get("revid"), "old_revid": r.get("old_revid"), "rcid": r.get("rcid"),
        "user": pseudonym(r.get("user")),
        "oldlen": r.get("oldlen"), "newlen": r.get("newlen"),
        "timestamp": r.get("timestamp"),
    }
    for r in kept
]

meta = {
    "source": "https://en.wikipedia.org/w/api.php?action=query&list=recentchanges&rcprop=title|ids|sizes|timestamp|user&rclimit=500",
    "saved": datetime.date.today().isoformat(),
    "note": (
        f"Real recent-changes records from a {len(records)}-record live sample: every "
        f"alert-worthy edit kept, plus every edit that removed at least {min_keep} bytes, "
        f"plus {normal} normal edits sampled. User handles replaced by salted, one-way "
        "pseudonyms (the salt is not stored); every other field untouched."
    ),
    "records": len(clean),
    "sampled_from": len(records),
    "alerts": alerts,
    "near_miss_removals": near_miss,
    "min_keep_bytes": min_keep,
    "normal_sampled": normal,
}
json.dump({"batchcomplete": "", "query": {"recentchanges": clean}, "_meta": meta},
          open(out, "w"), indent=2)
print(f"wrote {len(clean)} records to {out}: {alerts} alerts + {near_miss} near-miss "
      f"removals + {normal} normal (from {len(records)} live records)")
PY

rm -f "$RAW"
