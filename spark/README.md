# Spark stage

Two files:

| File | What it is |
|---|---|
| `wiki_deletions_stream.py` | The Structured Streaming job (Kafka -> console) |
| `wiki_deletions_lib.py` | Pure-Python rules shared by the job, the tests and the docs |
| `run_stream.sh` | The `spark-submit` command with `--packages` in one place |

## Run it

```bash
# streaming (reads Kafka topic wiki-deletions)
./run_stream.sh

# replay the saved fallback response -- no Kafka needed
./run_stream.sh --replay ../data/fallback_recentchanges.json

# replay + machine-readable aggregate (used by the end-to-end test)
./run_stream.sh --replay ../data/fallback_recentchanges.json --json
```

`run_stream.sh` expands to:

```bash
spark-submit --master 'local[*]' \
  --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1 \
  wiki_deletions_stream.py
```

Use the Scala version of your Spark build (`_2.12` or `_2.13`) and the exact
Spark version -- a mismatch fails at dependency resolution.

## What the job does

1. **Read** `readStream.format("kafka")` with `kafka.bootstrap.servers` and
   `subscribe=wiki-deletions`.
2. **Parse** with an **explicit schema** (`from_json`): `title`, `user`,
   `oldlen`, `newlen`, `delta`, `revid`, `eventtime` -- all strings on the
   wire, cast immediately after parsing.
3. **Clean & re-check** the alert rules defensively (`clean_alerts`), so a
   producer bug cannot flood the console. `delta` is recomputed when missing.
4. **Windowed aggregations** with a watermark:
   - per page: deletions, bytes removed, distinct editors;
   - per window: deletions, bytes removed, pages, editors.
5. **Print** the top-N pages per window once the watermark closes it
   (`append` mode), plus a window summary -- both human-readable.

```
.window(event_ts, "5 minutes")
.withWatermark("event_ts", "10 minutes")
.groupBy(window, title).agg(...)   ->  pages  (append)
.groupBy(window).agg(...)          ->  totals (append)
```

## Options worth knowing

| Option | Default | Why |
|---|---|---|
| `--starting-offsets` | `earliest` | `earliest` replays the topic (repeatable tests); `latest` reads only new data |
| `--checkpoint-root` | `./checkpoints` | two checkpoint dirs (`pages`, `totals`); delete them to reset the query |
| `--window` / `--watermark` | `5 minutes` / `10 minutes` | watermark tolerates late records; windows print after it passes |
| `--threshold` | `5000` | absolute deletion threshold in bytes |
| `--top-n` | `10` | pages per window |
| `--trigger` | `20 seconds` | micro-batch interval |

Output mode is chosen on purpose: `append` for the windowed aggregates (a
window appears exactly once, after the watermark closes it), `truncate=false`
is irrelevant here because the console rendering is done in `foreachBatch`.

## Privacy

`user` is only used to count distinct editors (`sha2` -> `approx_count_distinct`).
Handles are never printed, stored or grouped in the output; only aggregates
(counts, bytes, distinct-editor counts) reach the console.
