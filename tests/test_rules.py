# احمد ابوبكر حنفى عبدالخالق
"""Tests for the alert rules -- no Spark or Java needed.

These pin the behaviour that NiFi, Spark and the website all implement:
the known-sample cases route exactly as expected, and the real fallback
response aggregates to the documented counts.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

import wiki_deletions_lib as rules

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

SAMPLE = json.loads((DATA / "sample_known_records.json").read_text())
FALLBACK = json.loads((DATA / "fallback_recentchanges.json").read_text())
EXPECTED = json.loads((DATA / "expected_counts.json").read_text())
FALLBACK_RECORDS = FALLBACK["query"]["recentchanges"]


# ---------------------------------------------------------------------------
# Parsing helpers
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (12, 12),
        ("12", 12),
        ("-5000", -5000),
        (12.9, 12),
        ("12.9", 12),
        ("", None),
        (None, None),
        (True, None),
        ("not a number", None),
    ],
)
def test_as_int(value, expected):
    assert rules.as_int(value) == expected


def test_parse_timestamp_accepts_zulu_and_spark_formats():
    zulu = rules.parse_timestamp("2026-12-08T20:41:12Z")
    spark = rules.parse_timestamp("2026-12-08 20:41:12")
    offset = rules.parse_timestamp("2026-12-08T22:41:12+02:00")
    assert zulu == spark == offset == datetime(2026, 12, 8, 20, 41, 12, tzinfo=timezone.utc)


@pytest.mark.parametrize("value", [None, "", "not-a-date"])
def test_parse_timestamp_rejects_garbage(value):
    assert rules.parse_timestamp(value) is None


def test_normalise_record_computes_delta_and_editor():
    record = rules.normalise_record(
        {"title": " Page ", "oldlen": "9000", "newlen": 1000, "user": "editor-x",
         "timestamp": "2026-12-08T10:00:00Z", "revid": "7"}
    )
    assert record == {
        "title": "Page", "oldlen": 9000, "newlen": 1000, "delta": -8000,
        "revid": 7, "timestamp": datetime(2026, 12, 8, 10, 0, tzinfo=timezone.utc),
        "editor": "editor-x",
    }


@pytest.mark.parametrize(
    "record",
    [
        {"oldlen": 100, "newlen": 0, "timestamp": "2026-12-08T10:00:00Z"},  # no title
        {"title": "A", "newlen": 0, "timestamp": "2026-12-08T10:00:00Z"},   # no oldlen
        {"title": "A", "oldlen": 1, "timestamp": "2026-12-08T10:00:00Z"},   # no newlen
        {"title": "A", "oldlen": 1, "newlen": 0},                            # no timestamp
    ],
)
def test_normalise_record_drops_incomplete_records(record):
    assert rules.normalise_record(record) is None


# ---------------------------------------------------------------------------
# The known sample: every branch of the filter
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("case", SAMPLE["cases"], ids=[c["name"] for c in SAMPLE["cases"]])
def test_known_sample_routes_correctly(case):
    record, expect = case["record"], case["expect"]
    if expect.get("malformed"):
        assert rules.normalise_record(record) is None
        return
    decision = rules.classify(record, threshold=SAMPLE["threshold"])
    assert decision.keep is expect["keep"], case["name"]
    assert decision.reason == expect["reason"], case["name"]


def test_known_sample_has_matching_and_non_matching_records():
    keeps = [c for c in SAMPLE["cases"] if c["expect"]["keep"]]
    drops = [c for c in SAMPLE["cases"] if not c["expect"]["keep"]]
    assert keeps and drops, "the sample must exercise both routes"


# ---------------------------------------------------------------------------
# Rule priority and thresholds
# ---------------------------------------------------------------------------


def test_priority_big_deletion_beats_blanking():
    # 10 000 bytes removed AND the page was blanked -> the absolute rule wins.
    decision = rules.classify({"oldlen": 10000, "newlen": 0})
    assert decision.keep and decision.reason == rules.REASON_BIG_DELETION


def test_threshold_is_inclusive():
    assert rules.classify({"oldlen": 10000, "newlen": 5000}).keep
    assert not rules.classify({"oldlen": 10000, "newlen": 5001}).keep


def test_rules_can_be_switched_off():
    blanked = {"oldlen": 900, "newlen": 0}
    assert rules.classify(blanked).keep
    assert not rules.classify(blanked, blanking=False).keep


def test_custom_threshold():
    assert rules.classify({"oldlen": 1000, "newlen": 400}, threshold=500).keep
    assert not rules.classify({"oldlen": 1000, "newlen": 400}, threshold=700).keep


# ---------------------------------------------------------------------------
# Aggregation -- mirrors the Spark windowed aggregation
# ---------------------------------------------------------------------------


def test_window_start_floors_to_five_minutes():
    moment = datetime(2026, 12, 8, 20, 47, 31, tzinfo=timezone.utc)
    assert rules.window_start(moment) == datetime(2026, 12, 8, 20, 45, tzinfo=timezone.utc)


def test_aggregate_matches_documented_counts_for_the_fallback():
    agg = rules.aggregate(FALLBACK_RECORDS)
    assert agg["total"] == EXPECTED["total"]
    assert agg["kept"] == EXPECTED["kept"]
    assert agg["dropped"] == EXPECTED["dropped"]
    assert agg["malformed"] == EXPECTED["malformed"]
    assert agg["reasons"] == EXPECTED["reasons"]


def test_aggregate_top_pages_match_documented_counts():
    agg = rules.aggregate(FALLBACK_RECORDS)
    actual = [
        {"window_start": p["window_start"], "title": p["title"],
         "deletions": p["deletions"], "bytes_removed": p["bytes_removed"]}
        for window in agg["windows"] for p in window["top_pages"]
    ]
    key = lambda p: (p["window_start"], p["title"], p["deletions"], p["bytes_removed"])
    assert sorted(actual, key=key) == sorted(EXPECTED["alerts"], key=key)


def test_aggregate_counts_each_alert_once():
    agg = rules.aggregate(FALLBACK_RECORDS)
    assert agg["kept"] + agg["dropped"] + agg["malformed"] == agg["total"]
    assert sum(agg["reasons"].values()) == agg["kept"]


def test_aggregate_never_lists_editors():
    agg = rules.aggregate(FALLBACK_RECORDS)
    text = json.dumps(agg)
    for record in FALLBACK_RECORDS:
        assert record["user"] not in text, "an editor pseudonym leaked into the aggregate output"


# ---------------------------------------------------------------------------
# Formatting
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "expected"),
    [(0, "0 B"), (999, "999 B"), (1024, "1.0 KB"), (-5000, "-4.9 KB"), (5 * 1024 * 1024, "5.0 MB")],
)
def test_human_bytes(value, expected):
    assert rules.human_bytes(value) == expected


def test_formatting_rule_is_fixed_width():
    fmt = rules.Formatting(width=40)
    assert len(fmt.rule()) == 40
    assert len(fmt.rule("TITLE")) == 40
    assert "TITLE" in fmt.rule("TITLE")
