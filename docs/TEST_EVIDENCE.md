<!-- احمد ابوبكر حنفى عبدالخالق -->
# Test evidence

One entry per item in the assignment's test checklist. Entries marked
**automated** run in CI (`python3 -m pytest tests -q`, 133 tests, no Java
needed). Entries marked **executed** were really run on this machine against
live services; their captured output is in [`evidence/`](evidence/).

> **Dataset note:** the NiFi/Kafka captures below were recorded with an earlier
> 1 522-record fallback. The current fallback has 159 998 records (429 alerts
> across 213 windows, 159 569 dropped); `data/expected_counts.json` pins the
> current numbers, and the Spark replay was re-run on it
> (`spark-replay-console.txt`).

## Environment used for the real runs

| Component | Version |
|---|---|
| OS | Linux (x86_64) |
| JDK | Temurin 21.0.13.1+2 LTS |
| Apache NiFi | 1.28.1 (single-user, KRaft-free, HTTPS on 8443) |
| Apache Kafka | 3.9.1 (one broker, KRaft) |
| Apache Spark | 3.5.1 (Hadoop 3, Scala 2.12, `local[4]`) |
| Spark Kafka connector | `org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1` |
| Python | 3.14 |

## Executed runs (summary)

| Run | Command | Result | Evidence |
|---|---|---|---|
| Source | NiFi `GetFile` -> `SplitJson` | 1 522 records per fallback pass, queue counts visible | queue stats (below) |
| Filter | NiFi `RouteOnAttribute` | 1 522 in -> **22 alerts + 1 500 normal** | queue stats |
| Kafka | `kafka/consume.sh` | exactly **22 messages** from one pass: 20 big-deletion + 2 mass-removal | `nifi-to-kafka-messages.jsonl` |
| End-to-end (Spark replay) | `./run.sh replay` | exit 0, **429 alerts / 213 windows**, matches `expected_counts.json` | `spark-replay-console.txt` |
| Full chain | NiFi -> Kafka -> Spark streaming | Spark printed the window ranking for the NiFi messages | `spark-from-nifi-console.txt` |
| Streaming | Spark streaming from Kafka, watermark | windows print **only after the watermark closes them** | `spark-streaming-run1.txt` |
| Restart (Spark) | restart with the same `checkpoints/` | resumed at **batch 5** (not 0) | `spark-streaming-restart.txt` |
| Restart (NiFi) | `nifi.sh restart` | flow restored: 11 processors, 9 running (2 intentionally stopped), 0 queued | `nifi-restart.json` |
| Back-pressure | stop downstream, threshold 10, start source | alerts queue capped at exactly **10** | `backpressure.json` |

NiFi queue snapshot after the final flow (one fallback pass, 1 522 records):

```
SplitJson               in=    1 out= 1522
EvaluateJsonPath        in= 1522 out= 1522
UpdateAttribute x2      in= 1522 out= 1522
RouteOnAttribute        in= 1522 out= 1522
AttributesToJSON        in=   22 out=   22
PublishKafka_2_6        in=   22 out=   22   (acks=all)
LogAttribute (normal)   in= 1500
LogAttribute (errors)   in=    0
```

## Notes from the real NiFi run

- `PublishKafka_2_6` starts its Kafka producer lazily: the very first batch
  after a fresh flow start can be lost while it initializes (~30 s). Feed one
  warm-up batch, then run the real one -- the second pass published all 22
  alerts (topic offsets 46 -> 68).
- Reset a Kafka topic carefully: deletion is asynchronous. `./run.sh
  reset-topic` waits until the old topic is really gone before recreating it.

## The six checklist tests

### 1. Source test -- executed

- **Goal:** the first processor shows data.
- **Done:** `GetFile` read `fallback_recentchanges.json`; `SplitJson` produced
  1 522 flowfiles per pass (`split queue in=1 522`). The live `InvokeHTTP` source was
  also smoke-tested: HTTP 200, 500 records, 4 big deletions
  (`scripts/smoke_test_source.sh`).
- **For the UI submission:** screenshot the source queue and a Data Provenance
  entry (the REST run cannot screenshot provenance).

### 2. Filter test -- executed

- **Goal:** matching and non-matching records are routed correctly.
- **Done:** the known sample (20 hand-checked records) routes correctly in
  `tests/test_rules.py`; the real NiFi flow routed 1 522 records into 22 alerts
  and 1 500 normal records (20 big-deletion + 2 mass-removal), the expected
  counts for the earlier 1 522-record file.
- **Bug found and fixed by this test:** helper attributes referenced in the
  same `UpdateAttribute` are invisible to EL -- the flow now uses two
  `UpdateAttribute` stages.

### 3. Kafka test -- executed

- **Goal:** the console consumer shows exactly what NiFi published.
- **Done:** after one fallback pass, `kafka-console-consumer.sh --from-beginning`
  returned exactly 22 JSON records (saved in
  `evidence/nifi-to-kafka-messages.jsonl`), one per message, and the same
  records downstream in Spark. Each record contains `title`, sizes, `delta`,
  `revid`, `eventtime`, `reason` and the one-way `user_key` (the handle is
  hashed by NiFi before publishing and never reaches Kafka).
- **Topic:** `wiki-deletions` -- `kafka-topics.sh --bootstrap-server localhost:9092
  --create --topic wiki-deletions --partitions 3 --replication-factor 1`

### 4. End-to-end test -- executed

- **Goal:** a saved fallback response with known counts produces the expected
  counts.
- **Done:** the real Spark 3.5.1 job on the saved response:
  `spark-submit --master 'local[4]' spark/wiki_deletions_stream.py --replay data/fallback_recentchanges.json --json`
  -> **429 alerts, 213 windows**, identical to `data/expected_counts.json`.
- **Bug found and fixed:** `spark.read.json` needed `multiLine=true` for the
  pretty-printed response.

### 5. Restart test -- executed

- **Goal:** restart NiFi and the Spark query with the same checkpoint and show
  how the pipeline resumes.
- **Spark:** restarted with the same `checkpoints/`; the console continued at
  **batch 5** instead of batch 0 and only new windows were printed.
- **NiFi:** `nifi.sh restart`; afterwards the process group is intact
  (11 processors, 10 connections, 0 queued) and the processors that were
  running are running again.
- **Duplicates explained:** `foreachBatch` printing is at-least-once: a
  micro-batch that was printed but not committed before the kill is printed
  again on restart. The window aggregate is recomputed from the checkpointed
  state, so the counts remain correct -- only the print can repeat.

### 6. Back-pressure test -- executed

- **Goal:** small queue threshold, stop the downstream processor, start the
  source, show NiFi's reaction.
- **Done:** `PublishKafka_2_6` and `AttributesToJSON` stopped, the
  `RouteOnAttribute -> AttributesToJSON` connection threshold set to **10**,
  `GetFile` started. After 35 s the queue held exactly **10** flowfiles
  (`back_pressured: true`) -- NiFi stops scheduling upstream processors instead
  of dropping data or growing the queue. Everything was restored afterwards.
- **Evidence:** `evidence/backpressure.json`.

## Automated evidence (no Java needed)

```
$ python3 -m pytest tests -q
133 passed
```

| Test area | What is proven | File |
|---|---|---|
| Rules | parsing, thresholds, priority, boundary cases (exactly -5000 keeps, -4999 drops) | `tests/test_rules.py` |
| Known sample | 20 hand-checked records route to the expected branch | `data/sample_known_records.json` |
| Fallback counts | 159 998 records -> 429 kept / 159 569 dropped / 0 malformed | `data/expected_counts.json` |
| NiFi template | valid XML, processors, EL rules, topic, source URL, fallback wiring | `tests/test_flow_template.py` |
| Spark contracts | Kafka readStream, explicit schema, watermark + window, checkpoint, append mode, privacy hashing, multiLine replay | `tests/test_spark_contract.py` |
| Website | no external assets, themes, hidden scrollbars, responsive drawer, icons defined, instant theme switching, rule profiles, mobile overflow guard, JS rules == Python rules on every saved record + 20 known cases | `tests/test_website.py` |

## Still to capture from the NiFi UI (screenshots only)

- [x] Canvas with processors running -- `docs/screenshots/nifi-canvas-live.jpeg`
- [ ] Source queue + Data Provenance entry
- [x] `RouteOnAttribute` properties panel -- `docs/screenshots/nifi-routeonattribute-properties.jpeg`
- [x] `PublishKafka_2_6` properties -- `docs/screenshots/nifi-publishkafka-properties.jpeg`
- [ ] Back-pressure queue (red)

## Deep check -- 2026-12-13 (re-run on the current repo)

A fresh end-to-end check with the real services, not only the offline suite:

| Stage | What ran | Result |
|---|---|---|
| Automated suite | `python3 -m pytest tests -q` | **128 passed** |
| Offline Spark replay | `./run.sh replay` | exit 0, **429 alerts**, matches `expected_counts.json` |
| Kafka | `./run.sh kafka` + `./run.sh topic` | broker up, `wiki-deletions` with **3 partitions**, replication 1 |
| NiFi ingestion (live) | `./run.sh nifi`, then the processor status API | `InvokeHTTP` polled the real Wikipedia API twice; `SplitJson` emitted 1 000 flowfiles; **1 397 records** reached the filter |
| NiFi filtering | `RouteOnAttribute - filter` counters | **1 alert kept**, **1 397 routed to normal** (dropped) |
| NiFi -> Kafka | `PublishKafka_2_6` + console consumer | exactly one JSON object: `title`, `user_key` (SHA-256), `oldlen`, `newlen`, `delta`, `revid`, `eventtime`, `reason` -- **no raw handle** |
| Spark processing | `./run.sh stream --trigger "5 seconds"` on the same topic | the NiFi record printed as `Machine learning  1  9.6 KB` in window **21:45-21:50**; no errors |
| Dashboard live source | `./run.sh bridge --port 8767 --from-beginning` + the Local pipeline source | **1 Kafka alert received**, rendered as `KEEP -9.8 KB  Live bridge end-to-end [big-deletion]` |

Notes from this check:

- NiFi was served over plain HTTP on port 8081 in this environment (the
  documented default is HTTPS 8443). `run.sh` now re-detects the URL while
  NiFi starts, and `nifi-status` no longer asks for a password when the
  instance allows anonymous access.
- The dashboard bridge URL is configurable in Account, because port 8765 was
  already used by another local app on this machine.
- The Kafka topic also contained the dashboard's saved sample messages and
  smoke-test messages from this check; the NiFi-published record was the last
  one and is the one quoted above.

### NiFi audit -- two flow defects found and fixed

| Defect | Why it mattered | Fix |
|---|---|---|
| `blanked` used `delta` in the same `UpdateAttribute` that creates `delta` | EL only sees incoming attributes, so `blanked` was always false and emptied pages never matched the own rule | Compare `newlen` with `oldlen` directly; a test forbids same-stage references |
| Failure/retry relationships were auto-terminated (`InvokeHTTP`) or unconnected (`SplitJson`, `EvaluateJsonPath`, `AttributesToJSON`) | A source outage or a malformed record disappeared without a trace | Every failure/retry/unmatched path now reaches `LogAttribute - errors` |
| EL literals were hard-coded (`-5000`, `80`, `2000`) instead of using the spec constants | Changing a constant would leave the flow silently out of date | Expressions are generated from `THRESHOLD`, `MASS_RATIO_PERCENT`, `MASS_MIN_BYTES` |
| A stale copy of the flow was still running **flat on the NiFi root canvas** | It read the same API and fallback and published raw editor handles, bypassing the hashing | Stopped, its queues purged and deleted; only one process group remains |

After the fixes, a controlled fallback pass with five known records (two big
deletions, one blanked page, two ordinary edits) produced exactly:

- 3 Kafka messages -- `big-deletion`, `page-blanked`, `big-deletion` --
  every one carrying `user_key` (SHA-256) and no handle;
- Spark window `17:00-17:05` printed both `Fallback smoke big deletion`
  (10.7 KB) and `Fallback smoke blanked` (800 B);
- zero processor bulletins, zero invalid processors, zero queued flowfiles.


