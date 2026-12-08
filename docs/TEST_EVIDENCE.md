# Test evidence

One entry per item in the assignment's test checklist. Each entry says what to
do, what must happen, and what to capture as evidence. Entries marked
**automated** are already covered by `python3 -m pytest tests -q` (93 tests,
no Java needed); entries marked **executed** were really run on this machine
(JDK 21, Spark 3.5.1, Kafka 3.9.1); NiFi canvas items still need screenshots
from the NiFi UI.

## Real runs performed on this machine

Environment: Temurin JDK 21.0.13, Apache Spark 3.5.1 (Hadoop 3, Scala 2.12),
Apache Kafka 3.9.1 (KRaft, one broker), Python 3.14.

| Run | Command | Result |
|---|---|---|
| End-to-end replay | `spark-submit --master 'local[4]' spark/wiki_deletions_stream.py --replay data/fallback_recentchanges.json --json` | exit 0 · **12 alerts · 5 windows** · matches `data/expected_counts.json` |
| Kafka produce | `kafka/produce-sample.sh` | 12 messages into `wiki-deletions` |
| Kafka consume | `kafka/consume.sh -n 12` | exactly the 12 published JSON records |
| Streaming | `spark-submit --packages ... spark/wiki_deletions_stream.py --trigger "5 seconds"` | windows printed **only after the watermark closed them** (batch 3) with the top-N ranking |
| Restart | stop Spark, produce more records, restart with the same `checkpoints/` | resumed at **batch 5** (not 0); only new windows printed |

Captured outputs are in [`evidence/`](evidence/):

- `spark-replay-console.txt` -- the offline replay with the JSON summary
- `spark-streaming-run1.txt` -- first streaming run (watermark behaviour)
- `spark-streaming-restart.txt` -- restart run (resume + new windows)

### The restart test explained

Spark's checkpoint stores the Kafka offsets and the streaming state. On
restart with the same `checkpointLocation`, the query continues from the last
committed offsets -- that is why the console shows `batch 5` and not `batch 0`.
Duplicates can appear if a micro-batch was printed by `foreachBatch` but not
yet committed when the process was killed: on restart Spark re-processes that
batch ("at-least-once"). The window aggregate itself is recomputed from the
checkpointed state, so its counts stay correct; only the printing can repeat.

## Automated evidence (this repo, no Java needed)

```
$ python3 -m pytest tests -q
93 passed
```

| Test area | What is proven | File |
|---|---|---|
| Rules | parsing, thresholds, priority, boundary cases (exactly -5000 keeps, -4999 drops) | `tests/test_rules.py` |
| Known sample | 14 hand-checked records route to the expected branch (keep/drop/malformed) | `data/sample_known_records.json` |
| Fallback counts | the saved response aggregates to the documented counts (60 records, 12 kept, 48 dropped) | `data/expected_counts.json` |
| NiFi template | valid XML, expected processors, EL rules, topic, source URL, fallback feeds the same SplitJson | `tests/test_flow_template.py` |
| Spark contracts | readStream kafka, explicit schema, watermark+window, checkpoint, append mode, privacy hashing | `tests/test_spark_contract.py` |
| Website | no external assets, both themes, hidden scrollbars, responsive drawer, icons defined, JS rules == Python rules on 86 cases | `tests/test_website.py` |

These stand in for the pipeline tests that need services: they test the exact
rules and wiring, not a mock.

## 1. Source test -- manual

- **Goal:** the first processor shows data.
- **Do:** start `InvokeHTTP` (or `GetFile` with the fallback), open the queue
  between the source and `SplitJson`.
- **Expect:** queue count grows every 60 s; Data Provenance shows a `Response`
  flowfile with the API JSON.
- **Evidence:** screenshot of the queue count + provenance entry.
- **Offline check:** `./scripts/smoke_test_source.sh` curls the real API and
  prints records / kept / dropped.

## 2. Filter test -- manual + automated

- **Goal:** matching and non-matching records are routed correctly.
- **Do:** feed `data/sample_known_records.json` (or the fallback) and inspect
  the two queues after `RouteOnAttribute`.
- **Expect:** the `alerts` queue holds exactly the kept records (12 of 60 for
  the fallback), `unmatched` holds the normal edits.
- **Evidence:** screenshot of both queue counts; the automated equivalent is
  `tests/test_rules.py::test_known_sample_routes_correctly`.

## 3. Kafka test -- manual

- **Goal:** the topic contains exactly what NiFi published.
- **Do:** `cd kafka && ./consume.sh` while the flow runs.
- **Expect:** one pretty JSON object per alert, matching the NiFi alert queue
  (same count, same titles).
- **Evidence:** screenshot of the console consumer; keep the topic name and
  the create command (`kafka/README.md`).

## 4. End-to-end test -- fallback with known counts

- **Goal:** a saved response with known counts produces the expected output.
- **Do:**
  ```bash
  spark-submit spark/wiki_deletions_stream.py --replay data/fallback_recentchanges.json --json
  ```
  or, without Spark, `python3 -m pytest tests/test_rules.py -q`.
- **Expect:** 60 records -> 12 alerts (11 big-deletion, 1 mass-removal),
  48 dropped, 0 malformed -- exactly `data/expected_counts.json`.
- **Evidence:** console screenshot + the JSON block printed by `--json`.

## 5. Restart test -- manual

- **Goal:** the pipeline resumes after a restart.
- **Do:** with the same `--checkpoint-root`, stop the Spark query and NiFi,
  wait, restart both.
- **Expect:** Spark resumes from the committed offsets (no full replay), and
  the console continues with new windows.
- **Explain duplicates:** with `foreachBatch` and `append` mode, a micro-batch
  that was printed but not committed to the checkpoint can be printed again
  after a crash ("at-least-once"). The window aggregate itself is recomputed
  from the checkpointed state, so counts stay correct.
- **Evidence:** screenshots before/after + the `checkpoints/pages/offsets`
  content.

## 6. Back-pressure test -- manual

- **Goal:** show what NiFi does when a queue is full.
- **Do:** stop `PublishKafka_2_6`; set the `RouteOnAttribute -> AttributesToJSON`
  connection's back-pressure object threshold to 10; start the source.
- **Expect:** the queue reaches 10 flowfiles, turns red, upstream processors
  stop scheduling (their status shows the queue is full), and the source keeps
  producing only until its own queues fill.
- **Evidence:** screenshot of the full (red) queue + processor states; then
  reset the threshold to 10 000.

## Evidence checklist for the deliverable

- [ ] `01-source-queue.png`
- [ ] `02-filter-queues.png`
- [ ] `03-kafka-console.png`
- [ ] `04-spark-console.png` (live + replay)
- [ ] `05-restart-before-after.png`
- [ ] `06-backpressure.png`
- [ ] `07-nifi-canvas.png`
- [ ] `08-tests.png` (`93 passed`)
