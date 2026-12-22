<!-- احمد ابوبكر حنفى عبدالخالق -->
# Assignment compliance checklist

Every requirement from the Selected Topics project document, checked one by
one against this repository. Legend: **met** = delivered and verifiable here;
**separate** = handed in outside this public repository.

## 1. The project card -- #7 Wikipedia Big Deletions Alert

| Requirement | Status | Where / how |
|---|---|---|
| Detect edits that remove a large amount of text (vandalism candidates) | met | The whole pipeline; rules in `spark/wiki_deletions_lib.py` |
| Source: recent changes API; `sizes` gives `oldlen` / `newlen` | met | `nifi/build_template.py` (`InvokeHTTP` URL, `rcprop=...sizes...`), `data/fallback_recentchanges.json` |
| NiFi computes `${newlen:minus(${oldlen})}` | met | `nifi/build_template.py`, `UpdateAttribute - delta & helpers`; asserted by `tests/test_flow_template.py` |
| `RouteOnAttribute`: below -5000 B to alerts, everything else to normal | met | `RouteOnAttribute - filter`, single `alerts` expression |
| **Choose and justify your own threshold** | met | 5 000 B default; justified in README (Alert rules). Change `THRESHOLD` in `nifi/build_template.py` and regenerate the template, or set `--threshold` in Spark / the dashboard slider |
| **At least one rule of your own** | met (two) | `page-blanked` (newlen = 0) and `mass-removal` (>= 80 % and >= 2 000 B), justified in README and ARCHITECTURE |
| Show how many records are kept vs dropped | met | NiFi queue stats and Spark summary; `data/expected_counts.json`: 159 998 total, 429 kept, 159 569 dropped |
| Kafka topic `wiki-deletions` | met | `kafka/create-topics.sh`, `kafka/README.md` |
| Spark counts big deletions per page and per editor per window, prints most affected pages | met | Three aggregations: per page, per window and per editor (grouped by a one-way key); editors are counted, never named, per the ethics rule |
| Fallback: saved response with large deletions | met | `data/fallback_recentchanges.json` (429 alerts, 213 windows) |

## 2. General pipeline requirements

| Requirement | Status | Where / how |
|---|---|---|
| Live public source, free, no account or API key | met | MediaWiki API; `scripts/smoke_test_source.sh` |
| No data-generator script | met | Only the real API and the saved real response |
| Fallback saved from the real source | met | `data/fallback_recentchanges.json`, fetched by `scripts/fetch_fallback.sh` |
| Fallback replaces **only** the live call | met | `GetFile` feeds the same `SplitJson`; documented in `nifi/README.md` |
| Standard NiFi 1.28.1 processors | met | `nifi/wiki-deletions-flow.xml` |
| One local Kafka broker | met | `kafka/` |
| Spark in `local[*]` | met | `spark/run_stream.sh` |
| No paid services | met | Everything is free and local |
| Filter in NiFi before publishing | met | `RouteOnAttribute` before `PublishKafka_2_6` |
| Final output is the formatted console | met | Page ranking + window summary; `--replay` prints the same |

## 3. The Kafka backbone

| Requirement | Status | Where / how |
|---|---|---|
| NiFi publishes with `PublishKafka_2_6`, brokers + topic set | met | `nifi/build_template.py` (`localhost:9092`, `wiki-deletions`, `acks=all`) |
| Topic created before the flow, with `kafka-topics --create --topic ... --bootstrap-server localhost:9092` | met | `kafka/create-topics.sh` (exact flags), `kafka/README.md` |
| One JSON record per message (`SplitJson` / `AttributesToJSON`) | met | `SplitJson` -> ... -> `AttributesToJSON` -> `PublishKafka_2_6`; the editor handle is replaced by its SHA-256 `user_key` before publishing |
| Check the topic with the console consumer before Spark | met | `kafka/consume.sh`; captured messages in `docs/evidence/nifi-to-kafka-messages.jsonl` |

## 4. The Spark side

| Requirement | Status | Where / how |
|---|---|---|
| `readStream.format("kafka")`, `kafka.bootstrap.servers`, `subscribe` | met | `spark/wiki_deletions_stream.py`; `tests/test_spark_contract.py` |
| Cast `value` to string, `from_json` with an explicit schema | met | `ALERT_SCHEMA` declared by hand; no inference |
| `startingOffsets` chosen on purpose | met | `--starting-offsets earliest` (default, repeatable tests) / `latest` |
| `checkpointLocation` set (local folder) | met | Three checkpoints: `checkpoints/pages`, `checkpoints/totals`, `checkpoints/editors` |
| Output mode chosen on purpose | met | `append` with watermark (windowed results final once) |
| `truncate=false` for readable output | n/a -- better | There is no console sink: output is custom-formatted in `foreachBatch`, so nothing is ever truncated |
| At least one windowed aggregation with a watermark | met | 5-minute tumbling windows, 10-minute watermark |
| Transformation / enrichment / aggregation | met | Cast, validation, defensive re-check, hashing, three aggregations |

## 5. Controller services

| Requirement | Status | Where / how |
|---|---|---|
| DetectDuplicate / WebSocket services if used | n/a | This flow uses standard processors only -- documented in `nifi/README.md` |

## 6. Environment

| Requirement | Status | Where / how |
|---|---|---|
| Java JDK 21 with `JAVA_HOME` | met | JDK 21; `run.sh` auto-detects and exports it |
| Apache NiFi 1.28.1 | met | `run.sh`, `nifi/` |
| One local Kafka broker | met | Kafka 3.x/4.x, evidence with 3.9.1 |
| Spark `local[*]` | met | `spark/run_stream.sh`, `run.sh` |
| Exact Spark Kafka connector (`_2.12:3.5.1`) | met | `spark/run_stream.sh`, `SPARK_PACKAGE` |
| Python 3 | met | PySpark job and tests |
| Windows: Kafka via WSL2 | met | Noted in `docs/SETUP.md` |

## 7. Source smoke test

| Requirement | Status | Where / how |
|---|---|---|
| Confirm the source returns data before committing | met | `scripts/smoke_test_source.sh`; recorded in `docs/TEST_EVIDENCE.md` |

## 8. Data protection and ethics

| Requirement | Status | Where / how |
|---|---|---|
| Do not store or print user handles / identifiers | met | NiFi hashes the handle (`${user:hash('SHA-256')}`) before Kafka; Spark counts with the key and drops it; `tests/test_spark_contract.py` and `test_flow_template.py` pin it |
| Aggregates only (counts, shares, top pages) | met | Console output; `docs/ETHICS.md` |
| Only public fields | met | title, sizes, timestamp, revision id |
| Descriptive User-Agent | met | `WikiDeletionsPipeline/1.0 (course project; privacy-first)` |
| Respectful polling | met | Once per minute in NiFi |
| Required attributions | met | Wikipedia CC BY-SA noted in README and ETHICS |

## 9. The test checklist (Testing -- 2 marks)

| Test | Status | Evidence |
|---|---|---|
| Source test -- first processor shows data (queue counts + provenance) | met, executed | Queue stats in `docs/TEST_EVIDENCE.md`; provenance is a UI-only capture |
| Filter test -- known sample, matching vs non-matching routed correctly | met | `data/sample_known_records.json` (20 cases) + `tests/test_rules.py`; the real flow routed every pass |
| Kafka test -- console consumer shows exactly what NiFi published | met, executed | `docs/evidence/nifi-to-kafka-messages.jsonl` |
| End-to-end test -- saved fallback with known counts produces the expected counts | met, executed | `--replay` matches `data/expected_counts.json` (429 alerts, 213 windows) |
| Restart test -- NiFi and Spark restarted, same checkpoint, explain duplicates | met, executed | `spark-streaming-restart.txt` (resumed at batch 5), `nifi-restart.json` |
| Back-pressure test -- small threshold, downstream stopped, source started | met, executed | `docs/evidence/backpressure.json` (queue capped at exactly 10) |

## 10. What to hand in

| Deliverable | Status | Where |
|---|---|---|
| NiFi flow definition or template + running-canvas screenshots | met | `nifi/wiki-deletions-flow.xml`, `.json`; `docs/screenshots/nifi-canvas.jpeg`, `nifi-canvas-live.jpeg`, `nifi-routeonattribute-properties.jpeg`, `nifi-publishkafka-properties.jpeg` |
| Kafka topic names + commands | met | `kafka/create-topics.sh`, `kafka/README.md` |
| Spark script + `spark-submit --packages` command | met | `spark/wiki_deletions_stream.py`, `spark/run_stream.sh` |
| Recording / screenshots of console output | met | Text captures in `docs/evidence/`; dashboard console screenshot |
| Test evidence per test + presentation | met | `docs/TEST_EVIDENCE.md`, `docs/PRESENTATION.md` |
| Completed cover sheet (team members, Team ID) | **separate** | The official PDF is handed in directly; member IDs are personal data and are not published here (`docs/COVER_SHEET.md`) |

## 11. Grading rubric -- where each part is answered

| Part (marks) | Where it is shown |
|---|---|
| Data ingestion and filtering (4) | README (Alert rules, why three), `nifi/README.md`, kept/dropped counts in `expected_counts.json`, 20-case known sample |
| Data pipelining: publish (3) | `kafka/`, Kafka evidence, one JSON object per message in `DATA_DICTIONARY.md` |
| Data pipelining: process (3) | `spark/`, windowed aggregation with watermark, readable console output, `docs/diagrams/spark-internals.svg` |
| Testing (2) | `docs/TEST_EVIDENCE.md`, the offline suite, evidence files |
| Running (3) | README (architecture), `docs/ARCHITECTURE.md`, `docs/DEMO_SCRIPT.md` (live/recorded demo), Problems solved table |
| Questions (5) | `docs/PRESENTATION.md` -- questions list, one slide per stage |

## 12. Interpretation notes

- **"per user" vs privacy.** The card says to count per user, the same document
  forbids printing user handles. The job groups by a one-way `editor_key`
  (per page, per window and per editor), and the console prints only counts
  (editors, alerts, busiest editor) -- both requirements are satisfied.
- **`truncate=false`.** It applies to the built-in console sink. This job
  formats its own output, so nothing is truncated by design.
- **Threshold.** The card's -5000 is the default; it is configurable
  (`--threshold`, the NiFi property, the dashboard slider) and the choice is
  justified in the README.
