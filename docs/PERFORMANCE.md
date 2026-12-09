<!-- احمد ابوبكر حنفى عبدالخالق -->
# Performance and scaling

This page is about the *shape* of the cost -- what is linear, what is bounded,
what to measure -- rather than invented benchmark numbers. No formal benchmark
was run; the tables say what to measure and why.

## Where time goes

| Stage | Cost per record | Notes |
|---|---|---|
| NiFi: split + evaluate + route | O(1) | String attribute operations; one flowfile per change |
| Kafka publish / consume | O(1) amortised | Sequential disk + page cache |
| Spark: parse + clean | O(1) | Explicit schema, no inference |
| Spark: windowed aggregation | O(log P) per record amortised | P = pages in the open windows (state store) |
| Spark: top-N per window | O(P log P) once per window | P is small (tens to hundreds) |
| Console print | O(N) per window | N = top-N (default 10) |

Memory is bounded by the **state**, not by the stream: Spark keeps only
windows newer than the watermark -- with a 5-minute window and a 10-minute
watermark, at most a handful of windows are open at a time. Kafka retention is
the only thing that grows with volume, and it is configurable.

## Observed data sizes (the saved runs)

| Quantity | Value |
|---|---|
| Fallback records | 159 998 (three merged live API walks, 29 h 33 min of real edits) |
| Kept alerts | 429 (397 big-deletion, 5 page-blanked, 27 mass-removal) |
| Dropped | 159 569 |
| Closed windows | 213 |
| Fallback file | 50.6 MB |
| Dashboard demo set | 100 000 records (a subset of the fallback) |
| Kafka topic | 3 partitions, 429 messages per fallback pass |

These are small enough that every stage runs comfortably on a laptop with
`local[*]`; the pipeline is I/O-light and CPU-light by design.

## Why it stays cheap

- **Filtering happens before Kafka.** The topic carries 429 messages instead of
  159 998 per pass -- a 99.7 % reduction.
- **No schema inference.** `from_json` with a declared schema is constant cost
  per record; inference would scan the data first.
- **State is windowed.** The watermark discards old state, so a long-running
  query does not grow without bound.
- **Top-N, not full sort.** Only N pages per window are printed.
- **Approximate distinct counts.** `approx_count_distinct` trades a tiny error
  for a much smaller state than exact distinct.

## Tuning table

| Symptom | Knob | Effect |
|---|---|---|
| Windows print late | `--trigger 5 seconds` | Lower latency, more micro-batches |
| Too many open windows | Smaller `--watermark` | Less late-data tolerance, less state |
| Too few pages per window | `--top-n` | More output, same state |
| Too many alerts | Higher `--threshold` | Fewer, larger deletions only |
| More parallel Kafka consumers | More partitions (3 recommended minimum) | Parallelism is per partition |
| Huge console | `--top-n`, dashboard console limit | Output only, not processing |
| Long checkpoint recovery | Shorter retention, smaller watermark | Less state to restore |

## Scaling out (same shape, bigger boxes)

| Stage | Local now | At scale |
|---|---|---|
| Source | Poll every 60 s | Event-stream subscription / API shards |
| NiFi | One node | Cluster, per-queue thresholds |
| Kafka | 1 broker, 3 partitions | 3+ brokers, replication 2-3, 12+ partitions |
| Spark | `local[*]` | Cluster manager, executors, `--trigger` per SLA |
| State | Local disk checkpoints | Durable object store (HDFS/S3) |
| Sink | Console | Kafka sink, Grafana, Elasticsearch, paging |

Nothing in the code assumes a single machine: the Spark job is a normal
structured streaming application, and the Kafka scripts take a
`bootstrap-server` argument.

## What to measure next

1. **End-to-end latency**: edit timestamp -> console window line.
2. **Throughput**: records/second at each stage (NiFi counters, Kafka
   `kafka-consumer-groups.sh`, Spark's streaming tab).
3. **State size**: `checkpoints/pages`, `checkpoints/totals` and
   `checkpoints/editors` on disk over
   time -- should plateau under the watermark.
4. **Back-pressure threshold**: how often NiFi pauses upstream during the
   live demo.

Once those numbers exist, tuning is a matter of moving one knob at a time --
and the knob meanings are the table above.
