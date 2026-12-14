#!/usr/bin/env python3
# احمد ابوبكر حنفى عبدالخالق
"""
Wikipedia Big Deletions Alert -- Spark Structured Streaming consumer.

Pipeline
--------
NiFi (recent changes API -> filter) -> Kafka ``wiki-deletions`` -> **this job**
-> readable console output.

What the job does
-----------------
1. Reads the Kafka topic (``readStream.format("kafka")``).
2. Parses every message with an **explicit schema** (``from_json``).
3. Re-applies the alert rules defensively (a producer bug must not flood the
   console) and derives a human-readable alert reason.
4. Computes three **windowed aggregations** with a watermark:

   * per page   -- deletions, bytes removed, distinct editors
   * per window -- totals for the whole window
   * per editor -- counts per one-way editor key (never a handle)

5. Prints the top-N most affected pages per window in ``append`` mode: a
   window is printed exactly once, after the watermark has closed it.

Privacy
-------
NiFi hashes the handle before publishing, so Kafka carries only ``user_key``.
Spark uses it to count distinct editors (``sha2`` -> ``approx_count_distinct``)
and drops it. Handles are never printed, stored or grouped in the output. The
fallback fixture is anonymised.

Usage
-----
Streaming (the assignment command)::

    spark-submit --master 'local[*]' \
        --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1 \
        wiki_deletions_stream.py

Offline replay of the saved fallback response (no Kafka needed)::

    spark-submit --master 'local[*]' wiki_deletions_stream.py \
        --replay ../data/fallback_recentchanges.json
"""

from __future__ import annotations

import argparse
import json
import signal
import sys
from datetime import datetime, timezone

from pyspark.sql import DataFrame, Row, SparkSession, Window
from pyspark.sql import functions as F
from pyspark.sql.types import (
    LongType,
    StringType,
    StructField,
    StructType,
)

import wiki_deletions_lib as rules

# ---------------------------------------------------------------------------
# Explicit wire schema
# ---------------------------------------------------------------------------
# NiFi's AttributesToJSON writes every attribute as a JSON *string*, so the
# numeric fields are declared as strings here and cast right after parsing.
# This is the explicit contract between NiFi and Spark; do not let it drift.
ALERT_SCHEMA = StructType(
    [
        StructField("title", StringType(), True),
        StructField("user_key", StringType(), True),
        StructField("oldlen", StringType(), True),
        StructField("newlen", StringType(), True),
        StructField("delta", StringType(), True),
        StructField("revid", StringType(), True),
        StructField("eventtime", StringType(), True),
    ]
)

# Columns used by both the streaming and the replay paths.
RECORD_COLUMNS = [field.name for field in ALERT_SCHEMA.fields]


# ---------------------------------------------------------------------------
# Command line
# ---------------------------------------------------------------------------


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Wikipedia big-deletions alert consumer (Spark Structured Streaming).",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("--master", default=None, help="Spark master, e.g. 'local[*]'")
    parser.add_argument("--brokers", default="localhost:9092", help="Kafka bootstrap servers")
    parser.add_argument("--topic", default="wiki-deletions", help="Kafka topic to subscribe to")
    parser.add_argument(
        "--starting-offsets",
        choices=("earliest", "latest"),
        default="earliest",
        help="earliest replays the topic; latest reads only new messages",
    )
    parser.add_argument(
        "--threshold", type=int, default=rules.DEFAULT_THRESHOLD_BYTES,
        help="absolute deletion threshold in bytes (positive number)",
    )
    parser.add_argument(
        "--window", default=rules.DEFAULT_WINDOW,
        help="tumbling window, Spark interval syntax",
    )
    parser.add_argument(
        "--watermark", default=rules.DEFAULT_WATERMARK,
        help="late-data watermark, Spark interval syntax",
    )
    parser.add_argument("--top-n", type=int, default=rules.DEFAULT_TOP_N, help="pages per window")
    parser.add_argument(
        "--trigger", default="10 seconds",
        help="micro-batch interval (processingTime trigger)",
    )
    parser.add_argument(
        "--max-offsets-per-trigger", type=int, default=10_000,
        help="cap records per micro-batch (0 = no cap); keeps latency flat on a backlog",
    )
    parser.add_argument(
        "--shuffle-partitions", type=int, default=4,
        help="shuffle partitions for the windowed aggregations",
    )
    parser.add_argument(
        "--checkpoint-root", default="./checkpoints",
        help="parent folder for the checkpoint directories",
    )
    parser.add_argument(
        "--replay", metavar="FALLBACK_JSON", default=None,
        help="run the same aggregations once in batch mode on a saved API response",
    )
    parser.add_argument(
        "--json", action="store_true",
        help="with --replay: also print the aggregate as JSON (for test assertions)",
    )
    return parser.parse_args(argv)


# ---------------------------------------------------------------------------
# Session
# ---------------------------------------------------------------------------


def build_spark(args: argparse.Namespace) -> SparkSession:
    builder = (
        SparkSession.builder.appName("WikiBigDeletionsAlert")
        .config("spark.sql.shuffle.partitions", str(max(1, args.shuffle_partitions)))
        # MediaWiki timestamps are UTC; make Spark's windows UTC too so the
        # console labels match the timestamps in NiFi/Kafka.
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.sql.streaming.forceDeleteTempCheckpointLocation", "true")
        # AQE coalesces the small micro-batch shuffles -- less overhead per batch.
        .config("spark.sql.adaptive.enabled", "true")
        .config("spark.sql.adaptive.coalescePartitions.enabled", "true")
        # On Ctrl+C let the JVM shutdown hook close the open windows gracefully
        # instead of killing a micro-batch halfway through.
        .config("spark.sql.streaming.stopGracefullyOnShutdown", "true")
    )
    if args.master:
        builder = builder.master(args.master)
    spark = builder.getOrCreate()
    spark.sparkContext.setLogLevel("WARN")
    # PySpark installs a SIGINT handler that calls cancelAllJobs() through
    # py4j *from the signal handler*. During a Ctrl+C shutdown the JVM is
    # already closing the gateway, so that call fails with a scary reentrant
    # read traceback. Use the plain Python handler instead: it only raises
    # KeyboardInterrupt, and run_streaming() stops the queries from the main
    # thread.
    signal.signal(signal.SIGINT, signal.default_int_handler)
    return spark


# ---------------------------------------------------------------------------
# Transformations (shared by streaming and replay)
# ---------------------------------------------------------------------------


def clean_alerts(df: DataFrame, threshold: int) -> DataFrame:
    """Cast, validate, filter and annotate a frame of raw alert records.

    This is the single transformation used by both the Kafka stream and the
    offline replay, so a replay test really exercises the production logic.
    """
    if "delta" not in df.columns:
        df = df.withColumn("delta", F.lit(None).cast(LongType()))

    typed = (
        df.select(
            F.col("title").cast(StringType()).alias("title"),
            F.col("user_key").cast(StringType()).alias("user_key"),
            F.col("oldlen").cast(LongType()).alias("oldlen"),
            F.col("newlen").cast(LongType()).alias("newlen"),
            F.col("delta").cast(LongType()).alias("delta"),
            F.col("revid").cast(LongType()).alias("revid"),
            F.col("eventtime").cast(StringType()).alias("eventtime"),
        )
        .withColumn("event_ts", F.to_timestamp("eventtime"))
        # NiFi already computes delta; recomputing when it is missing keeps
        # the job correct for manually produced messages and for replay.
        .withColumn(
            "delta",
            F.when(F.col("delta").isNull(), F.col("newlen") - F.col("oldlen"))
            .otherwise(F.col("delta")),
        )
        # Anonymous, one-way editor key: enough to count distinct editors,
        # useless for identifying anybody. NiFi already hashes the handle
        # before Kafka; hashing again is defence in depth, and the key is
        # dropped before any aggregation or output.
        .withColumn("editor_key", F.sha2(F.coalesce(F.col("user_key"), F.lit("anonymous")), 256))
        .filter(F.col("title").isNotNull() & F.col("oldlen").isNotNull())
        .filter(F.col("newlen").isNotNull() & F.col("event_ts").isNotNull())
        .filter(F.col("delta") < 0)
    )

    big = F.col("delta") <= F.lit(-threshold)
    blank = F.col("newlen") == 0
    mass = (
        (F.col("newlen") * 100 <= F.col("oldlen") * (100 - rules.MASS_REMOVAL_RATIO_PERCENT))
        & (F.col("delta") <= -rules.MASS_REMOVAL_MIN_BYTES)
    )

    return (
        typed.filter(big | blank | mass)
        .withColumn(
            "reason",
            F.when(big, rules.REASON_BIG_DELETION)
            .when(blank, rules.REASON_PAGE_BLANKED)
            .when(mass, rules.REASON_MASS_REMOVAL),
        )
        .drop("user_key")
    )


def drop_repeats(alerts: DataFrame) -> DataFrame:
    """Count each edit once, however often NiFi delivered it.

    The live source re-reads overlapping windows of the API, so Kafka delivery
    is at-least-once. ``revid`` identifies the edit; a message without one
    (hand-made) falls back to its title, time and sizes. Needs a watermark on
    ``event_ts`` already, which bounds the state Spark keeps.
    """
    key = F.coalesce(
        F.col("revid").cast(StringType()),
        F.concat_ws("|", "title", "eventtime", "oldlen", "newlen"),
    )
    return (
        alerts.withColumn("dedup_key", key)
        .dropDuplicatesWithinWatermark(["dedup_key"])
        .drop("dedup_key", "revid")
    )


def page_aggregates(alerts: DataFrame, window: str) -> DataFrame:
    """Big deletions per page inside each tumbling window."""
    return (
        alerts.groupBy(F.window("event_ts", window).alias("event_window"), "title")
        .agg(
            F.count(F.lit(1)).alias("deletions"),
            F.sum(-F.col("delta")).alias("bytes_removed"),
            F.approx_count_distinct("editor_key").alias("editors"),
        )
    )


def window_aggregates(alerts: DataFrame, window: str) -> DataFrame:
    """Totals for each tumbling window (aggregates only, no identifiers)."""
    return (
        alerts.groupBy(F.window("event_ts", window).alias("event_window"))
        .agg(
            F.count(F.lit(1)).alias("deletions"),
            F.sum(-F.col("delta")).alias("bytes_removed"),
            F.approx_count_distinct("title").alias("pages"),
            F.approx_count_distinct("editor_key").alias("editors"),
        )
    )


def editor_aggregates(alerts: DataFrame, window: str) -> DataFrame:
    """Big deletions per editor inside each tumbling window.

    This is the assignment's "per user" count. It groups by the one-way
    ``editor_key`` -- never by the handle -- so the console can report editor
    aggregates (how many editors, how concentrated the deletions are) without
    printing anything that identifies a person.
    """
    return (
        alerts.groupBy(F.window("event_ts", window).alias("event_window"), "editor_key")
        .agg(
            F.count(F.lit(1)).alias("deletions"),
            F.sum(-F.col("delta")).alias("bytes_removed"),
            F.approx_count_distinct("title").alias("pages"),
        )
    )


# ---------------------------------------------------------------------------
# Console rendering
# ---------------------------------------------------------------------------

LINE = "=" * 78
THIN = "-" * 78


def as_utc(moment: datetime) -> datetime:
    """Make a collected timestamp UTC.

    Spark computes windows in UTC (the session timezone), but PySpark converts
    timestamps to *local* time when they are collected into Python. This
    converts them back so console labels match NiFi and Kafka.
    """
    if moment.tzinfo is None:
        return moment.astimezone(timezone.utc)
    return moment.astimezone(timezone.utc)


def window_label(window: Row | dict) -> str:
    start = as_utc(window["start"] if isinstance(window, dict) else window.start)
    end = as_utc(window["end"] if isinstance(window, dict) else window.end)
    return f"{start:%H:%M}–{end:%H:%M} UTC"


def print_page_batch(batch_df: DataFrame, batch_id: int, top_n: int) -> None:
    if batch_df.isEmpty():
        return

    ranked = (
        batch_df.withColumn(
            "rank",
            F.row_number().over(
                Window.partitionBy("event_window").orderBy(
                    F.col("bytes_removed").desc(), F.col("title").asc()
                )
            ),
        )
        .filter(F.col("rank") <= top_n)
        .orderBy(F.col("event_window").asc(), F.col("rank").asc())
    )

    rows = ranked.collect()
    if not rows:
        return

    current_window = None
    print()
    print(LINE)
    print(f" WIKI BIG-DELETIONS  |  page ranking  |  batch {batch_id}")
    print(LINE)

    for row in rows:
        label = window_label(row.event_window)
        if label != current_window:
            current_window = label
            print()
            print(f" WINDOW {label}")
            print(THIN)
            print(f" {'#':>3}  {'PAGE':<44} {'EDITS':>5} {'REMOVED':>10} {'EDITORS':>7}")
            print(THIN)
        title = row.title if len(row.title) <= 44 else row.title[:41] + "..."
        print(
            f" {row.rank:>3}  {title:<44} {row.deletions:>5} "
            f"{rules.human_bytes(int(row.bytes_removed)):>10} {row.editors:>7}"
        )
    print()


def print_window_batch(batch_df: DataFrame, batch_id: int) -> None:
    if batch_df.isEmpty():
        return

    rows = batch_df.orderBy(F.col("event_window").asc()).collect()
    print()
    print(LINE)
    print(f" WINDOW SUMMARY  |  batch {batch_id}")
    print(THIN)
    for row in rows:
        print(
            f" {window_label(row.event_window)}  "
            f"|  alerts {row.deletions:>4}  "
            f"|  removed {rules.human_bytes(int(row.bytes_removed)):>9}  "
            f"|  pages {row.pages:>3}  |  editors {row.editors:>3}"
        )
    print(LINE)
    print()


def print_editor_batch(batch_df: DataFrame, batch_id: int) -> None:
    """Per-window editor aggregates -- counts only, never a handle."""
    if batch_df.isEmpty():
        return

    rows = (
        batch_df.groupBy("event_window")
        .agg(
            F.count(F.lit(1)).alias("editors"),
            F.sum("deletions").alias("alerts"),
            F.max("deletions").alias("busiest"),
        )
        .orderBy(F.col("event_window").asc())
        .collect()
    )
    if not rows:
        return

    print()
    print(LINE)
    print(f" EDITOR SUMMARY  |  batch {batch_id}  |  counts only, no handles")
    print(THIN)
    print(f" {'WINDOW':<20} {'EDITORS':>8} {'ALERTS':>7} {'MAX/EDITOR':>11}")
    for row in rows:
        print(
            f" {window_label(row.event_window):<20} {row.editors:>8} "
            f"{row.alerts:>7} {row.busiest:>11}"
        )
    print(LINE)
    print()


# ---------------------------------------------------------------------------
# Streaming
# ---------------------------------------------------------------------------


def read_kafka(spark: SparkSession, args: argparse.Namespace) -> DataFrame:
    reader = (
        spark.readStream.format("kafka")
        .option("kafka.bootstrap.servers", args.brokers)
        .option("subscribe", args.topic)
        .option("startingOffsets", args.starting_offsets)
        .option("failOnDataLoss", "false")
    )
    if args.max_offsets_per_trigger and args.max_offsets_per_trigger > 0:
        reader = reader.option("maxOffsetsPerTrigger", str(args.max_offsets_per_trigger))
    return reader.load()


def run_streaming(spark: SparkSession, args: argparse.Namespace) -> None:
    raw = read_kafka(spark, args)

    parsed = (
        raw.select(F.from_json(F.col("value").cast("string"), ALERT_SCHEMA).alias("record"))
        .select("record.*")
    )

    # Watermark must be applied before the windowed aggregation.
    alerts = drop_repeats(
        clean_alerts(parsed, args.threshold).withWatermark("event_ts", args.watermark)
    )

    print()
    print(LINE)
    print(" WIKI BIG-DELETIONS ALERT  |  Spark Structured Streaming")
    print(LINE)
    print(f" topic={args.topic}  brokers={args.brokers}  startingOffsets={args.starting_offsets}")
    print(f" threshold={args.threshold} B  window={args.window}  watermark={args.watermark}")
    print(f" outputMode=append  trigger={args.trigger}  topN={args.top_n}")
    print(LINE)
    print()

    pages = page_aggregates(alerts, args.window)
    totals = window_aggregates(alerts, args.window)
    editors = editor_aggregates(alerts, args.window)

    pages_query = (
        pages.writeStream.outputMode("append")
        .foreachBatch(lambda df, batch_id: print_page_batch(df, batch_id, args.top_n))
        .option("checkpointLocation", f"{args.checkpoint_root}/pages")
        .trigger(processingTime=args.trigger)
        .queryName("top-pages")
        .start()
    )

    totals_query = (
        totals.writeStream.outputMode("append")
        .foreachBatch(print_window_batch)
        .option("checkpointLocation", f"{args.checkpoint_root}/totals")
        .trigger(processingTime=args.trigger)
        .queryName("window-summary")
        .start()
    )

    editors_query = (
        editors.writeStream.outputMode("append")
        .foreachBatch(print_editor_batch)
        .option("checkpointLocation", f"{args.checkpoint_root}/editors")
        .trigger(processingTime=args.trigger)
        .queryName("editor-summary")
        .start()
    )

    print(f" Started: {pages_query.name}, {totals_query.name} and {editors_query.name}")
    print(
        f" Checkpoints: {args.checkpoint_root}/pages , {args.checkpoint_root}/totals"
        f" , {args.checkpoint_root}/editors"
    )
    print(" Press Ctrl+C to stop.\n")

    stop_requested: list[bool] = []

    def request_stop(signum: int, frame: object) -> None:
        # Never raise from the signal handler: the wait below blocks inside a
        # py4j socket read, and a KeyboardInterrupt there prints a scary
        # traceback while the JVM is shutting down. Just record the request;
        # the one-second wait loop notices it and stops the queries from the
        # main thread.
        stop_requested.append(True)

    previous = signal.signal(signal.SIGINT, request_stop)
    try:
        while not stop_requested:
            if spark.streams.awaitAnyTermination(timeout=1):
                break
    except KeyboardInterrupt:
        pass
    except Exception:
        # The JVM can close the gateway during a normal Ctrl+C shutdown; only
        # swallow that when we actually asked to stop.
        if not stop_requested:
            raise
    finally:
        signal.signal(signal.SIGINT, previous)
        # Stop from the main thread only; if the JVM is already shutting down
        # the gateway can be gone, and a failed stop must not print a
        # traceback on top of a normal Ctrl+C.
        for query in spark.streams.active:
            try:
                query.stop()
            except Exception:
                pass
        try:
            spark.stop()
        except Exception:
            pass
        print(" Stopped.")


# ---------------------------------------------------------------------------
# Offline replay (tests)
# ---------------------------------------------------------------------------


def run_replay(spark: SparkSession, args: argparse.Namespace) -> int:
    """Run the same cleaning + aggregation in batch mode on the fallback file."""
    # The saved API response is one pretty-printed JSON document, not JSON
    # Lines, so multiLine must be enabled (this bit us in a real run).
    payload = spark.read.option("multiLine", "true").json(args.replay)
    if "query" not in payload.columns:
        print(f"ERROR: {args.replay} is not a MediaWiki API response", file=sys.stderr)
        return 2

    raw = (
        payload.select(F.explode("query.recentchanges").alias("change"))
        .select("change.*")
        .select(
            F.col("title"),
            F.col("user").alias("user_key"),
            F.col("oldlen"),
            F.col("newlen"),
            F.lit(None).cast(LongType()).alias("delta"),
            F.col("revid"),
            F.col("timestamp").alias("eventtime"),
        )
    )

    alerts = clean_alerts(raw, args.threshold).cache()
    pages = page_aggregates(alerts, args.window)
    totals = window_aggregates(alerts, args.window)
    editors = editor_aggregates(alerts, args.window)

    print()
    print(LINE)
    print(f" OFFLINE REPLAY  |  {args.replay}")
    print(LINE)

    print_page_batch(pages, 0, args.top_n)
    print_window_batch(totals, 0)
    print_editor_batch(editors, 0)
    print(f" TOTAL alerts: {alerts.count()}")

    if args.json:
        summary = {
            "alerts": alerts.count(),
            "pages": [
                {
                    "window_start": as_utc(row.event_window.start).isoformat(),
                    "title": row.title,
                    "deletions": row.deletions,
                    "bytes_removed": int(row.bytes_removed),
                    "editors": row.editors,
                }
                for row in pages.orderBy("event_window", F.col("bytes_removed").desc()).collect()
            ],
            "windows": [
                {
                    "window_start": as_utc(row.event_window.start).isoformat(),
                    "deletions": row.deletions,
                    "bytes_removed": int(row.bytes_removed),
                    "pages": row.pages,
                    "editors": row.editors,
                }
                for row in totals.orderBy("event_window").collect()
            ],
        }
        print(json.dumps(summary, indent=2))

    return 0


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    spark = build_spark(args)
    try:
        if args.replay:
            return run_replay(spark, args)
        run_streaming(spark, args)
        return 0
    finally:
        spark.stop()


if __name__ == "__main__":
    raise SystemExit(main())
