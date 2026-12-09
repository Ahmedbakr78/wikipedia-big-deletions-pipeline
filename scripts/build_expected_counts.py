#!/usr/bin/env python3
"""Regenerate data/expected_counts.json from the saved fallback response.

Uses the same rules as Spark (spark/wiki_deletions_lib.py), so the document
can never disagree with the code or the pipeline.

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


def main() -> int:
    payload = json.loads(FALLBACK.read_text())
    records = payload["query"]["recentchanges"]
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
        f"wrote {EXPECTED.relative_to(ROOT)}: {expected['total']} records, "
        f"{expected['kept']} kept, {expected['dropped']} dropped, "
        f"{len(agg['windows'])} windows"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
