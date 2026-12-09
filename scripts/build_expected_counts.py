#!/usr/bin/env python3
# احمد ابوبكر حنفى عبدالخالق
"""Regenerate data/expected_counts.json from the saved fallback response.

Also validates the fallback's invariants first, so a bad file (raw handles,
page ids, edit comments, missing fields) fails loudly instead of quietly
poisoning the tests. Uses the same rules as Spark
(spark/wiki_deletions_lib.py), so the document can never disagree with the
code or the pipeline.

    python3 scripts/build_expected_counts.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "spark"))

import wiki_deletions_lib as rules  # noqa: E402  (path first)

FALLBACK = ROOT / "data" / "fallback_recentchanges.json"
EXPECTED = ROOT / "data" / "expected_counts.json"

# The fields the pipeline actually needs -- and nothing that identifies a person.
ALLOWED_FIELDS = {"type", "ns", "title", "revid", "old_revid", "rcid", "user", "oldlen", "newlen", "timestamp"}
FORBIDDEN_FIELDS = {"pageid", "comment", "ip", "logid", "logparams"}


def check(records: list[dict]) -> None:
    problems = []
    for index, record in enumerate(records):
        name = record.get("title") or f"record {index}"
        extra = set(record) & FORBIDDEN_FIELDS
        if extra:
            problems.append(f"{name}: forbidden fields {sorted(extra)}")
        unknown = set(record) - ALLOWED_FIELDS
        if unknown:
            problems.append(f"{name}: unexpected fields {sorted(unknown)}")
        if not record.get("title"):
            problems.append(f"record {index}: no title")
        if rules.parse_timestamp(record.get("timestamp")) is None:
            problems.append(f"{name}: unparseable timestamp")
        for field in ("oldlen", "newlen"):
            if rules.as_int(record.get(field)) is None:
                problems.append(f"{name}: missing {field}")
        user = str(record.get("user") or "")
        if user and not (user == "anonymous" or user.startswith("editor-")):
            problems.append(f"{name}: user is not a pseudonym")
    if problems:
        print("fallback validation failed:", file=sys.stderr)
        for problem in problems[:20]:
            print(f"  - {problem}", file=sys.stderr)
        raise SystemExit(1)


def main() -> int:
    payload = json.loads(FALLBACK.read_text())
    records = payload["query"]["recentchanges"]
    check(records)
    agg = rules.aggregate(records)

    expected = {
        "total": agg["total"],
        "kept": agg["kept"],
        "dropped": agg["dropped"],
        "malformed": agg["malformed"],
        "reasons": agg["reasons"],
        "alerts": [
            {
                "window_start": page["window_start"],
                "title": page["title"],
                "deletions": page["deletions"],
                "bytes_removed": page["bytes_removed"],
            }
            for window in agg["windows"]
            for page in window["top_pages"]
        ],
    }
    EXPECTED.write_text(json.dumps(expected, indent=2) + "\n")
    print(
        f"validated {len(records)} records; wrote {EXPECTED.relative_to(ROOT)}: "
        f"{expected['total']} total, {expected['kept']} kept, "
        f"{expected['dropped']} dropped, {len(agg['windows'])} windows"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
