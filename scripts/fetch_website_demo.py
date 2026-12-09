#!/usr/bin/env python3
# احمد ابوبكر حنفى عبدالخالق
"""Fetch a larger, privacy-safe MediaWiki recent-changes sample for the dashboard.

The project fallback in ``data/fallback_recentchanges.json`` is deliberately
small (it is what NiFi replays). The browser control room can happily show a
much bigger, more realistic sample, so this script pages through the live
public API and writes ``website/data/demo-records.json`` + ``.js``.

Privacy rules (the same as the pipeline):
  * user handles are replaced by stable sha256 pseudonyms;
  * edit comments are never requested;
  * page ids are dropped;
  * only public fields are kept: type, ns, title, revision ids, sizes,
    timestamp and the pseudonymised user.

Usage:
    python3 scripts/fetch_website_demo.py [--pages 6] [--limit 500]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_JSON = ROOT / "website" / "data" / "demo-records.json"
OUT_JS = ROOT / "website" / "data" / "demo-records.js"
API = "https://en.wikipedia.org/w/api.php"
USER_AGENT = "WikiDeletionsPipeline/1.0 (course project; privacy-first)"


def fetch_page(params: dict) -> dict:
    """One API call with polite retries for 429 / 5xx / maxlag."""
    url = f"{API}?{urllib.parse.urlencode(params)}"
    delay = 5
    for attempt in range(5):
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 4:
                raise
            retry_after = error.headers.get("Retry-After")
            wait = int(retry_after) if retry_after and retry_after.isdigit() else delay
            print(f"HTTP {error.code}: retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
            delay = min(delay * 2, 60)
    raise RuntimeError("unreachable")


def fetch(pages: int, limit: int) -> list[dict]:
    records: list[dict] = []
    cont: str | None = None
    for page in range(pages):
        params = {
            "action": "query",
            "list": "recentchanges",
            "rcprop": "title|ids|sizes|timestamp|user",
            "rclimit": str(limit),
            "rcnamespace": "0",
            "format": "json",
            "maxlag": "5",
        }
        if cont:
            params["rccontinue"] = cont
        payload = fetch_page(params)
        batch = payload.get("query", {}).get("recentchanges", [])
        records.extend(batch)
        cont = payload.get("continue", {}).get("rccontinue")
        print(f"page {page + 1}/{pages}: {len(batch)} records", file=sys.stderr)
        if not cont:
            break
        time.sleep(1.0)  # be polite to the public API
    return records


def pseudonym(user: str | None, cache: dict[str, str]) -> str:
    if not user:
        return "anonymous"
    if user == "anonymous" or user.startswith("editor-"):
        return user  # already safe, keep it stable
    if user not in cache:
        cache[user] = "editor-" + hashlib.sha256(user.encode()).hexdigest()[:6]
    return cache[user]


def clean(records: list[dict]) -> list[dict]:
    seen: set[int] = set()
    names: dict[str, str] = {}
    out: list[dict] = []
    for record in records:
        rcid = record.get("rcid")
        if rcid in seen:
            continue
        seen.add(rcid)
        out.append({
            "type": record.get("type"),
            "ns": record.get("ns"),
            "title": record.get("title"),
            "revid": record.get("revid"),
            "old_revid": record.get("old_revid"),
            "rcid": rcid,
            "user": pseudonym(record.get("user"), names),
            "oldlen": record.get("oldlen"),
            "newlen": record.get("newlen"),
            "timestamp": record.get("timestamp"),
        })
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pages", type=int, default=6, help="API pages to fetch (500 records each)")
    parser.add_argument("--limit", type=int, default=500, help="records per page (API maximum 500)")
    parser.add_argument("--from-fallback", action="store_true", help="use data/fallback_recentchanges.json instead of the live API")
    parser.add_argument("--merge", action="append", default=[], metavar="JSON",
                        help="merge records from an extra raw API response (repeatable)")
    args = parser.parse_args()

    source_meta: dict = {}
    if args.from_fallback:
        fallback = ROOT / "data" / "fallback_recentchanges.json"
        fallback_payload = json.loads(fallback.read_text())
        source_meta = fallback_payload.get("_meta", {})
        records = clean(fallback_payload["query"]["recentchanges"])
    else:
        existing = []
        if OUT_JSON.exists():
            existing = json.loads(OUT_JSON.read_text()).get("query", {}).get("recentchanges", [])
        records = clean(existing + fetch(args.pages, args.limit))
    for extra in args.merge:
        payload = json.loads(Path(extra).read_text())
        extra_records = payload if isinstance(payload, list) else payload.get("query", {}).get("recentchanges", [])
        records = clean(records + extra_records)
        print(f"merged {len(extra_records)} records from {extra}", file=sys.stderr)
    records.sort(key=lambda record: record.get("timestamp") or "", reverse=True)
    if not records:
        print("the API returned no records -- keeping the existing demo data", file=sys.stderr)
        return 1

    sys.path.insert(0, str(ROOT / "spark"))
    import wiki_deletions_lib as rules  # noqa: E402

    agg = rules.aggregate(records)
    if agg["kept"] == 0 and OUT_JSON.exists():
        print("this live window has no alerts -- keeping the existing demo data", file=sys.stderr)
        print("try again later or fetch more pages with --pages", file=sys.stderr)
        return 2

    canonical = json.dumps(records, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    meta = {
        "source": "MediaWiki recent-changes API (en.wikipedia.org)",
        "saved": source_meta.get("saved") or time.strftime("%Y-%m-%d"),
        "records": len(records),
        "sampled_from": source_meta.get("sampled_from") or len(records),
        "alerts": agg["kept"],
        "normal_sampled": source_meta.get("normal_sampled") or agg["dropped"],
        "anonymised": "user handles replaced by one-way pseudonyms; edit comments and page ids dropped",
        "sha256": hashlib.sha256(canonical).hexdigest(),
        "generator": "scripts/fetch_website_demo.py",
    }
    payload = {"_meta": meta, "batchcomplete": "", "query": {"recentchanges": records}}
    OUT_JSON.write_text(json.dumps(payload, indent=2) + "\n")
    OUT_JS.write_text("window.DEMO_META =" + json.dumps(meta) + ";\n" + "window.DEMO_RECORDS =" + json.dumps(records) + ";\n")

    span = f"{records[-1]['timestamp']} .. {records[0]['timestamp']}"
    print(f"wrote {len(records)} records to {OUT_JSON.relative_to(ROOT)} and .js", file=sys.stderr)
    print(f"time span: {span}", file=sys.stderr)
    print(f"kept: {agg['kept']}  dropped: {agg['dropped']}  reasons: {agg['reasons']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
