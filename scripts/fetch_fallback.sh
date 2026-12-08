#!/usr/bin/env bash
# Save a live API response as the project fallback, with user handles
# replaced by stable pseudonyms (privacy rule).
#
#   ./fetch_fallback.sh [output.json]
set -euo pipefail

OUT="${1:-data/fallback_recentchanges.json}"
URL="https://en.wikipedia.org/w/api.php?action=query&list=recentchanges&rcprop=title%7Cids%7Csizes%7Ctimestamp%7Cuser&rclimit=500&rcnamespace=0&format=json"
RAW="$(mktemp)"

curl -sS -m 30 -A 'WikiDeletionsPipeline/1.0 (course project; privacy-first)' -o "$RAW" "$URL"

python3 - "$RAW" "$OUT" <<'PY'
import hashlib, json, sys

raw, out = sys.argv[1], sys.argv[2]
payload = json.load(open(raw))

names = {}
def pseudonym(user):
    if not user:
        return "anonymous"
    if user not in names:
        names[user] = "editor-" + hashlib.sha256(user.encode()).hexdigest()[:6]
    return names[user]

records = [
    {
        "type": r.get("type"), "ns": r.get("ns"), "title": r.get("title"),
        "revid": r.get("revid"), "old_revid": r.get("old_revid"), "rcid": r.get("rcid"),
        "user": pseudonym(r.get("user")),
        "oldlen": r.get("oldlen"), "newlen": r.get("newlen"),
        "timestamp": r.get("timestamp"),
    }
    for r in payload.get("query", {}).get("recentchanges", [])
]
json.dump({"batchcomplete": "", "query": {"recentchanges": records}}, open(out, "w"), indent=2)
print(f"wrote {len(records)} records to {out} (user handles pseudonymised)")
PY

rm -f "$RAW"
