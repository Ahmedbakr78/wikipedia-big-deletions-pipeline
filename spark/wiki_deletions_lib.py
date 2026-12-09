# احمد ابوبكر حنفى عبدالخالق
"""Pure-Python rules shared by the Spark job, the tests and the docs.

This module deliberately has **no PySpark import**: the alert rules can be
tested on any machine (and in CI) without Java or Spark installed.

The same rules are implemented in three places, on purpose:

============================  ============================================
Place                         Why
============================  ============================================
``nifi/wiki-deletions-flow.xml``  NiFi filters *before* Kafka (assignment rule)
``spark/wiki_deletions_stream.py`` Spark re-checks the threshold defensively
``website/app.js``               The demo console explains the same logic
============================  ============================================

``tests/test_rules.py`` pins the expected behaviour so the three
implementations cannot silently drift apart.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Iterable, Mapping

# ---------------------------------------------------------------------------
# Tunables -- keep in sync with nifi/build_template.py
# ---------------------------------------------------------------------------

DEFAULT_THRESHOLD_BYTES = 5_000
"""Absolute threshold: a single edit that removes 5 000 bytes or more."""

MASS_REMOVAL_RATIO_PERCENT = 80
"""Own rule: alert when at least 80 % of a page is removed."""

MASS_REMOVAL_MIN_BYTES = 2_000
"""...but only when at least 2 000 bytes were actually removed."""

DEFAULT_WINDOW = "5 minutes"
DEFAULT_WATERMARK = "10 minutes"
DEFAULT_TOP_N = 10

REASON_BIG_DELETION = "big-deletion"
REASON_PAGE_BLANKED = "page-blanked"
REASON_MASS_REMOVAL = "mass-removal"

REASONS = (REASON_BIG_DELETION, REASON_PAGE_BLANKED, REASON_MASS_REMOVAL)


# ---------------------------------------------------------------------------
# Parsing / normalising
# ---------------------------------------------------------------------------


def as_int(value: Any) -> int | None:
    """Best-effort integer conversion for values coming from JSON or NiFi.

    NiFi attributes are always strings, while the MediaWiki API returns real
    JSON numbers, so both representations must be accepted.
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    text = str(value).strip()
    if not text:
        return None
    try:
        return int(text)
    except ValueError:
        try:
            return int(float(text))
        except ValueError:
            return None


def parse_timestamp(value: Any) -> datetime | None:
    """Parse a MediaWiki timestamp (``2026-12-08T20:41:12Z``) to UTC."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    text = str(value).strip()
    if not text:
        return None
    # MediaWiki uses ISO-8601 with a trailing Z. Python < 3.11 does not
    # accept "Z" in fromisoformat, and Spark sends "2026-12-08 20:41:12".
    text = text.replace("Z", "+00:00").replace(" ", "T", 1)
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def normalise_record(record: Mapping[str, Any]) -> dict[str, Any] | None:
    """Turn one raw MediaWiki recent-change into the canonical alert record.

    Returns ``None`` when the record cannot be used (missing title, sizes or
    timestamp). ``user`` is kept only so Spark can count distinct editors; it
    is never written to the console or to disk.
    """
    title = str(record.get("title") or "").strip()
    oldlen = as_int(record.get("oldlen"))
    newlen = as_int(record.get("newlen"))
    timestamp = parse_timestamp(record.get("timestamp") or record.get("eventtime"))

    if not title or oldlen is None or newlen is None or timestamp is None:
        return None

    return {
        "title": title,
        "oldlen": oldlen,
        "newlen": newlen,
        "delta": newlen - oldlen,
        "revid": as_int(record.get("revid")),
        "timestamp": timestamp,
        "editor": str(record.get("user") or "anonymous"),
    }


# ---------------------------------------------------------------------------
# Alert rules
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class AlertDecision:
    keep: bool
    reason: str | None = None


def classify(
    record: Mapping[str, Any],
    *,
    threshold: int = DEFAULT_THRESHOLD_BYTES,
    blanking: bool = True,
    mass_removal: bool = True,
    mass_removal_min_bytes: int = MASS_REMOVAL_MIN_BYTES,
    mass_removal_ratio_percent: int = MASS_REMOVAL_RATIO_PERCENT,
) -> AlertDecision:
    """Apply the three alert rules in the same priority order as NiFi.

    1. ``big-deletion``  : ``delta <= -threshold`` (the assignment rule)
    2. ``page-blanked``   : ``newlen == 0`` (own rule -- a blanked page is a
       strong vandalism signal even when the page was small)
    3. ``mass-removal``   : at least 80 % of the page removed *and* at least
       2 000 bytes removed (own rule -- catches targeted vandalism on
       medium-sized pages that never reaches the absolute threshold)
    """
    oldlen = as_int(record.get("oldlen"))
    newlen = as_int(record.get("newlen"))
    if oldlen is None or newlen is None:
        return AlertDecision(False, None)

    delta = newlen - oldlen
    if delta >= 0:
        return AlertDecision(False, None)

    if delta <= -threshold:
        return AlertDecision(True, REASON_BIG_DELETION)

    if blanking and newlen == 0:
        return AlertDecision(True, REASON_PAGE_BLANKED)

    if (
        mass_removal
        and oldlen > 0
        and newlen * 100 <= oldlen * (100 - mass_removal_ratio_percent)
        and delta <= -mass_removal_min_bytes
    ):
        return AlertDecision(True, REASON_MASS_REMOVAL)

    return AlertDecision(False, None)


# ---------------------------------------------------------------------------
# Aggregation (mirrors the Spark windowed aggregation)
# ---------------------------------------------------------------------------


def window_start(moment: datetime, window_minutes: int = 5) -> datetime:
    """Floor a timestamp to the start of a tumbling window."""
    moment = moment.astimezone(timezone.utc)
    floored_minute = (moment.minute // window_minutes) * window_minutes
    return moment.replace(minute=floored_minute, second=0, microsecond=0)


def aggregate(
    records: Iterable[Mapping[str, Any]],
    *,
    threshold: int = DEFAULT_THRESHOLD_BYTES,
    window_minutes: int = 5,
    top_n: int = DEFAULT_TOP_N,
) -> dict[str, Any]:
    """Aggregate raw recent-change records exactly like the Spark job.

    Returns a plain dictionary so tests (and the expected-counts document)
    can assert on it. Editors are counted, never listed.
    """
    total = 0
    malformed = 0
    kept = 0
    dropped = 0
    reasons: Counter[str] = Counter()

    pages: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"deletions": 0, "bytes_removed": 0, "editors": set()}
    )
    windows: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"deletions": 0, "bytes_removed": 0, "pages": set(), "editors": set()}
    )

    for raw in records:
        total += 1
        record = normalise_record(raw)
        if record is None:
            malformed += 1
            continue

        decision = classify(record, threshold=threshold)
        if not decision.keep:
            dropped += 1
            continue

        kept += 1
        reasons[decision.reason or "unknown"] += 1

        start = window_start(record["timestamp"], window_minutes).isoformat()
        page_key = (start, record["title"])
        page = pages[page_key]
        page["deletions"] += 1
        page["bytes_removed"] += -record["delta"]
        page["editors"].add(record["editor"])

        window = windows[start]
        window["deletions"] += 1
        window["bytes_removed"] += -record["delta"]
        window["pages"].add(record["title"])
        window["editors"].add(record["editor"])

    top_pages = []
    for (start, title), page in sorted(
        pages.items(), key=lambda item: (-item[1]["bytes_removed"], item[0])
    ):
        top_pages.append(
            {
                "window_start": start,
                "title": title,
                "deletions": page["deletions"],
                "bytes_removed": page["bytes_removed"],
                "editors": len(page["editors"]),
            }
        )

    per_window = []
    for start, window in sorted(windows.items()):
        per_window.append(
            {
                "window_start": start,
                "deletions": window["deletions"],
                "bytes_removed": window["bytes_removed"],
                "pages": len(window["pages"]),
                "editors": len(window["editors"]),
                "top_pages": [
                    page
                    for page in top_pages
                    if page["window_start"] == start
                ][:top_n],
            }
        )

    return {
        "total": total,
        "malformed": malformed,
        "kept": kept,
        "dropped": dropped,
        "reasons": dict(reasons),
        "top_pages": top_pages[:top_n],
        "windows": per_window,
    }


def human_bytes(value: int) -> str:
    """Format a byte count for the console output."""
    sign = "-" if value < 0 else ""
    value = abs(value)
    for unit in ("B", "KB", "MB", "GB"):
        if value < 1024 or unit == "GB":
            if unit == "B":
                return f"{sign}{value} B"
            return f"{sign}{value:.1f} {unit}"
        value /= 1024
    return f"{sign}{value:.1f} GB"


@dataclass
class Formatting:
    """Small helpers used by the console renderer."""

    width: int = 72
    fill: str = "-"
    lines: list[str] = field(default_factory=list)

    def rule(self, title: str = "") -> str:
        if not title:
            return self.fill * self.width
        label = f" {title} "
        remaining = max(self.width - len(label), 0)
        left = remaining // 2
        return self.fill * left + label + self.fill * (remaining - left)

    def row(self, *cells: str, widths: tuple[int, ...] = ()) -> str:
        parts = []
        for index, cell in enumerate(cells):
            width = widths[index] if index < len(widths) else None
            parts.append(str(cell).ljust(width) if width else str(cell))
        return " | ".join(part.rstrip() for part in parts)
