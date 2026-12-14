# احمد ابوبكر حنفى عبدالخالق
"""Contract tests for the Spark stage that run without Java.

They assert the script keeps the shape the assignment requires (Kafka source,
explicit schema, watermark + window, checkpoint, deliberate output mode) and
that the documented spark-submit command carries the Kafka connector package.
"""

from __future__ import annotations

import py_compile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPARK = ROOT / "spark"
STREAM = (SPARK / "wiki_deletions_stream.py").read_text()
LIB = (SPARK / "wiki_deletions_lib.py").read_text()
RUN = (SPARK / "run_stream.sh").read_text()


def test_scripts_compile():
    py_compile.compile(str(SPARK / "wiki_deletions_stream.py"), doraise=True)
    py_compile.compile(str(SPARK / "wiki_deletions_lib.py"), doraise=True)


def test_reads_kafka_with_explicit_options():
    assert 'readStream.format("kafka")' in STREAM
    assert 'kafka.bootstrap.servers' in STREAM
    assert '"subscribe"' in STREAM
    assert 'startingOffsets' in STREAM


def test_parses_json_with_an_explicit_schema():
    assert "from_json" in STREAM
    assert "ALERT_SCHEMA = StructType(" in STREAM
    for field in ("title", "oldlen", "newlen", "delta", "revid", "eventtime"):
        assert f'StructField("{field}"' in STREAM


def test_windowed_aggregation_with_watermark():
    assert "withWatermark" in STREAM
    assert 'F.window("event_ts"' in STREAM
    assert "groupBy" in STREAM


def test_checkpoint_and_output_mode_are_deliberate():
    assert STREAM.count("checkpointLocation") >= 2
    assert 'outputMode("append")' in STREAM
    # append needs a watermark, which is applied before the aggregation call
    assert STREAM.index("withWatermark") < STREAM.index("pages = page_aggregates(alerts")


def test_console_output_is_readable():
    assert "WIKI BIG-DELETIONS" in STREAM
    assert "human_bytes" in STREAM


def test_privacy_editor_handles_are_hashed_and_dropped():
    # NiFi hashes the handle before Kafka; the wire schema carries only the key.
    assert 'StructField("user_key"' in STREAM
    assert 'StructField("user"' not in STREAM
    assert "sha2" in STREAM
    assert 'drop("user_key"' in STREAM
    assert "approx_count_distinct" in STREAM


def test_counts_big_deletions_per_editor_without_naming_them():
    # the assignment's "per user" count: an explicit groupBy on the one-way key
    assert "def editor_aggregates" in STREAM
    assert 'groupBy(F.window("event_ts", window).alias("event_window"), "editor_key")' in STREAM
    # the console shows counts only, never a handle
    assert "counts only, no handles" in STREAM


def test_replay_reads_the_multiline_fallback():
    # the saved API response is one pretty-printed JSON document
    assert 'option("multiLine", "true")' in STREAM


def test_run_script_has_the_kafka_package():
    assert "--packages" in RUN
    assert "org.apache.spark:spark-sql-kafka-0-10_" in RUN
    assert "--master 'local[*]'" in RUN


def test_library_has_no_pyspark_dependency():
    assert "pyspark" not in LIB, "the rules library must stay importable without Spark"


def test_repeated_deliveries_are_counted_once():
    # NiFi polls overlapping windows: de-duplicate on revid, after the
    # watermark (which bounds the state) and before every aggregation
    assert 'dropDuplicatesWithinWatermark(["dedup_key"])' in STREAM
    assert 'F.col("revid").cast(StringType())' in STREAM
    assert STREAM.index("alerts = drop_repeats(") < STREAM.index("pages = page_aggregates(alerts")
