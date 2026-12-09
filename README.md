<div align="center">

# Wikipedia Big Deletions Alert

### A real-time data pipeline: NiFi → Kafka → Spark Structured Streaming → console

**Selected Topic 7** · Real-Time Data Pipeline Projects · **Provided by Ahmed Abobakr**

[![Tests](https://img.shields.io/badge/tests-93%20passed-brightgreen)](#testing)
[![Apache NiFi](https://img.shields.io/badge/Apache%20NiFi-1.28.1-728da3)](https://nifi.apache.org/)
[![Apache Kafka](https://img.shields.io/badge/Apache%20Kafka-one%20local%20broker-231f20)](https://kafka.apache.org/)
[![Apache Spark](https://img.shields.io/badge/Apache%20Spark-3.5.1-e25a1c)](https://spark.apache.org/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776ab)](https://www.python.org/)
[![Privacy](https://img.shields.io/badge/privacy-aggregates%20only-7c5cff)](#privacy)
[![License](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

Detect edits that remove a large amount of text from Wikipedia -- candidates for
vandalism review -- and print a readable, windowed ranking in real time.

</div>

---

## Table of contents

- [Why this project](#why-this-project)
- [Architecture](#architecture)
- [The pipeline in one record](#the-pipeline-in-one-record)
- [Alert rules](#alert-rules)
- [Quickstart](#quickstart)
- [Repository layout](#repository-layout)
- [Stage 1 -- NiFi: ingest and filter](#stage-1--nifi-ingest-and-filter)
- [Stage 2 -- Kafka: transport](#stage-2--kafka-transport)
- [Stage 3 -- Spark: process](#stage-3--spark-process)
- [Testing](#testing)
- [The control room website](#the-control-room-website)
- [Privacy and ethics](#privacy)
- [Problems solved](#problems-solved)
- [Releases](#releases)
- [Credits](#credits)

---

## Why this project

Wikipedia is edited thousands of times per hour. Some edits are constructive,
some are vandalism that deletes whole sections. A human cannot watch the feed,
but a pipeline can: ingest the public recent-changes API, keep only edits that
removed a suspicious amount of text, buffer them in Kafka, and aggregate them in
Spark over five-minute windows so reviewers see *which pages* are losing the most
content right now.

This repository is the complete project: the NiFi flow, the Kafka setup, the
Spark job, the tests, the documentation, and a dashboard that replays the whole
pipeline in the browser.

## Architecture

<img src="docs/diagrams/architecture.svg" alt="Architecture: public source or fallback -> NiFi -> Kafka -> Spark -> console" width="100%">

```mermaid
flowchart LR
    A[("Public source<br/>MediaWiki API")] --> N
    B[["Saved fallback<br/>(same response shape)"]] -. replaces only the live call .-> N
    N["Apache NiFi 1.28.1<br/>ingest · split · filter"] --> K[("Apache Kafka<br/>wiki-deletions")]
    K --> S["Apache Spark 3.5.1<br/>Structured Streaming<br/>window + watermark"]
    S --> C["Console<br/>readable aggregates"]
```

| Stage | Tool | Job |
|---|---|---|
| Ingest & filter | Apache NiFi 1.28.1 | Poll the API, one flowfile per change, apply the rules |
| Transport | Apache Kafka | One topic, one JSON record per message, replayable |
| Process | Apache Spark 3.5.1 | Explicit schema, defensive re-check, 5-min windowed aggregation |
| Present | Console (+ website) | Top affected pages per window, readable output |

## The pipeline in one record

<img src="docs/diagrams/data-flow.svg" alt="One record: raw JSON -> delta -> rules -> Kafka message -> Spark aggregation" width="100%">

A raw recent change carries `title`, `oldlen`, `newlen`, `timestamp` and a
`user` handle. NiFi computes `delta = newlen - oldlen`, applies the rules, and
publishes one JSON object per kept record:

```json
{"title":"Cloud computing","user":"editor-3f2a91","oldlen":"48210","newlen":"41500",
 "delta":"-6710","revid":"1390300001","eventtime":"2026-12-08T21:40:00Z","reason":"big-deletion"}
```

Spark reads it with an explicit schema, hashes the editor handle for distinct
counting, aggregates per page and per window, and prints the ranking.

## Alert rules

`delta = newlen - oldlen` (negative = text removed). Rules are applied in this
priority order, identically in NiFi, Spark and the website demo:

| Priority | Rule | Condition | Example |
|---|---|---|---|
| 1 | `big-deletion` | `delta <= -5000` | 48 210 → 41 500 B (-6 710) |
| 2 | `page-blanked` | `newlen == 0` | 1 200 → 0 B |
| 3 | `mass-removal` | `>= 80 % removed` **and** `delta <= -2000` | 4 000 → 700 B (-82.5 %, -3 300) |

Why the two extra rules? A 3 000-byte page losing 2 500 bytes is obviously
suspect, but it never reaches the absolute 5 000-byte threshold. A blanked page
is the strongest vandalism signal of all, even for a tiny page. The priority
order guarantees each record is reported with exactly one reason.

> The 5 000-byte threshold is configurable (`--threshold` in Spark, a NiFi
> property) so the team can tune it against real data.

## Quickstart

Prerequisites: JDK 21, NiFi 1.28.1, one Kafka broker, Spark 3.5.1, Python 3.

### One command (auto-detects local installs)

```bash
./run.sh status     # what was found: Java, Spark, Kafka, NiFi, broker, API
./run.sh all        # tests + real Spark replay (needs no services)
./run.sh kafka      # start a local broker if needed
./run.sh topic      # create wiki-deletions
./run.sh nifi       # deploy + start the NiFi flow (NIFI_PASSWORD required)
./run.sh consume    # check what NiFi published
./run.sh stream     # Spark Structured Streaming
./run.sh website    # the dashboard on http://localhost:8080
./run.sh stop       # stop Spark, NiFi and Kafka
```

`./run.sh --help` lists every command and the environment variables.

### Manual

```bash
# 0) tests -- no Java needed
pip install -r requirements-dev.txt
python3 -m pytest tests -q                 # 93 passed

# 1) Kafka topic
cd kafka && ./create-topics.sh             # creates wiki-deletions

# 2) NiFi flow
python3 nifi/build_template.py             # regenerate the template
NIFI_PASSWORD='...' ./run.sh nifi          # or import the template in the UI

# 3) check what NiFi published
cd kafka && ./consume.sh

# 4) Spark
cd spark && ./run_stream.sh                # streaming
# or offline, without Kafka:
./run_stream.sh --replay ../data/fallback_recentchanges.json
```

Full details: [`docs/SETUP.md`](docs/SETUP.md) ·
[`nifi/README.md`](nifi/README.md) · [`kafka/README.md`](kafka/README.md) ·
[`spark/README.md`](spark/README.md)

## Repository layout

```
.
├── run.sh                            # one command for every stage
├── data/
│   ├── fallback_recentchanges.json   # real saved API response (anonymised)
│   ├── sample_known_records.json     # 14 hand-checked filter cases
│   └── expected_counts.json          # expected aggregation of the fallback
├── nifi/
│   ├── build_template.py            # declarative flow spec -> XML
│   ├── wiki-deletions-flow.xml      # the generated NiFi template
│   ├── deploy_flow.py               # import + start the flow via the REST API
│   └── README.md                    # processors, properties, back-pressure test
├── kafka/
│   ├── create-topics.sh             # idempotent topic creation
│   ├── consume.sh                   # pretty console consumer
│   ├── produce-sample.sh            # feed 12 sample alerts
│   ├── sample-messages.jsonl
│   └── README.md
├── spark/
│   ├── wiki_deletions_stream.py     # Structured Streaming job
│   ├── wiki_deletions_lib.py        # pure-Python rules (shared by tests/docs)
│   ├── run_stream.sh                # spark-submit with --packages
│   └── README.md
├── scripts/
│   ├── smoke_test_source.sh         # 10-minute source check
│   ├── fetch_fallback.sh            # save + anonymise a live response
│   └── verify_all.sh                # every offline check
├── tests/                           # 93 tests, no Java needed
├── docs/
│   ├── ARCHITECTURE.md              ├── PRESENTATION.md
│   ├── SETUP.md                     ├── ETHICS.md
│   ├── TEST_EVIDENCE.md             ├── COVER_SHEET.md
│   ├── DEMO_SCRIPT.md               ├── evidence/ (real run outputs)
│   ├── diagrams/                    # SVG diagrams
│   └── screenshots/                 # dashboard screenshots
├── website/                         # the control room dashboard
└── .github/workflows/ci.yml
```

## Stage 1 -- NiFi: ingest and filter

The flow is generated from a short declarative spec, so the XML and the docs
cannot drift apart:

```bash
python3 nifi/build_template.py --check   # CI fails if the XML is stale
```

```
InvokeHTTP (live) ──┐
                    ├─► SplitJson ─► EvaluateJsonPath ─► UpdateAttribute x2 ─► RouteOnAttribute ─alerts─► AttributesToJSON ─► PublishKafka_2_6 ─► LogAttribute
GetFile (fallback) ─┘                                                                          └─unmatched─► LogAttribute
```

| Processor | Key properties |
|---|---|
| `InvokeHTTP` | GET, recent-changes URL, descriptive User-Agent, 60 s timer |
| `GetFile` | `./fallback`, `fallback_recentchanges\.json`, keep source |
| `SplitJson` | `$.query.recentchanges[*]` |
| `EvaluateJsonPath` | `title`, `oldlen`, `newlen`, `user`, `revid`, `eventtime` |
| `UpdateAttribute` (2 stages) | `delta = ${newlen:minus(${oldlen})}`, helper booleans, `reason` |
| `RouteOnAttribute` | `alerts = ${delta:le(-5000):or(${massRemoval}):or(${blanked})}` |
| `AttributesToJSON` | one JSON object as flowfile content |
| `PublishKafka_2_6` | `bootstrap.servers=localhost:9092`, `topic=wiki-deletions`, `acks=all` |

**Controller services:** none needed for this project (no `DetectDuplicate`,
no WebSocket). The fallback branch feeds the *same* `SplitJson`, so the saved
response replaces only the live HTTP call.

## Stage 2 -- Kafka: transport

```bash
kafka-topics.sh --bootstrap-server localhost:9092 \
  --create --topic wiki-deletions --partitions 3 --replication-factor 1

kafka-console-consumer.sh --bootstrap-server localhost:9092 \
  --topic wiki-deletions --from-beginning
```

`kafka/consume.sh` pretty-prints each JSON message; `kafka/produce-sample.sh`
sends 12 sample alerts so the Spark stage can be tested without NiFi.

## Stage 3 -- Spark: process

```bash
spark-submit --master 'local[*]' \
  --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1 \
  spark/wiki_deletions_stream.py
```

What the job does:

1. `readStream.format("kafka")` on `wiki-deletions`.
2. `from_json` with an **explicit schema** (all wire fields are strings).
3. Cast, validate, re-apply the rules defensively, hash the editor handle.
4. `withWatermark("event_ts", "10 minutes")`.
5. Two windowed aggregations (5-minute tumbling windows):

```
 WIKI BIG-DELETIONS  |  page ranking  |  batch 12
==============================================================================
 WINDOW 21:40-21:45 UTC
------------------------------------------------------------------------------
   #  PAGE                                           EDITS    REMOVED  EDITORS
   1  Cloud computing                                    2    40.2 KB        2
   2  Open-source software                               1    11.6 KB        1
   3  Apache Spark                                       1    11.5 KB        1
```

Output mode `append`: a window is printed exactly once, when the watermark
closes it. Checkpoints (`checkpoints/pages`, `checkpoints/totals`) make the
query restart-safe. `--replay data/fallback_recentchanges.json` runs the same
logic in batch mode without Kafka.

## Testing

93 automated tests, none of which need Java/Spark/NiFi:

```bash
python3 -m pytest tests -q      # 93 passed
./scripts/verify_all.sh         # tests + template freshness + compile + website
```

| Area | Tests |
|---|---|
| Alert rules, priority, boundaries | `tests/test_rules.py` |
| Known sample (keep/drop/malformed) | `data/sample_known_records.json` + tests |
| Fallback counts (1 522 → 22 kept, 1 500 dropped) | `tests/test_rules.py` vs `data/expected_counts.json` |
| NiFi template structure + EL | `tests/test_flow_template.py` |
| Spark script contracts | `tests/test_spark_contract.py` |
| Website structure + JS/Python rule parity | `tests/test_website.py` |

The six manual checklist tests (source, filter, Kafka, end-to-end, restart,
back-pressure) are documented one by one with commands, expected results and
screenshot checklists in [`docs/TEST_EVIDENCE.md`](docs/TEST_EVIDENCE.md).

### Really executed (JDK 21 · Spark 3.5.1 · Kafka 3.9.1)

```
spark-submit --master 'local[4]' spark/wiki_deletions_stream.py \
  --replay data/fallback_recentchanges.json --json
  -> 22 alerts, 14 windows, matches data/expected_counts.json

kafka/create-topics.sh -> wiki-deletions created
kafka/produce-sample.sh -> 12 messages; kafka/consume.sh -n 12 -> exactly those 12
spark-submit --packages ... wiki_deletions_stream.py --trigger "5 seconds"
  -> windows printed only after the watermark closed them
restart with the same checkpoints/ -> resumed at batch 5, only new windows

NiFi 1.28.1 deployed via the REST API (11 processors, 10 connections)
  fallback pass -> 1 522 records -> 22 alerts + 1 500 normal (matches the rules)
  kafka console consumer -> exactly the 12 messages of one pass
  spark streaming on NiFi's topic -> window ranking printed
  back-pressure -> alerts queue capped at 10 with the downstream stopped
  nifi.sh restart -> flow restored and running
```

Outputs are kept in [`docs/evidence/`](docs/evidence/).

## The control room website

A dependency-free dashboard in `website/`: open `index.html` -- no build, no
server, no network.

<p>
<img src="docs/screenshots/website-overview-dark.jpeg" alt="Dashboard overview in dark mode" width="49%">
<img src="docs/screenshots/website-overview-light.jpeg" alt="Dashboard overview in light mode" width="49%">
</p>

- **Light / dark / system** themes, five accent colours, density and font scale.
- **Mobile ready**: the sidebar becomes a drawer below 960 px (and folds to an
  icon rail on desktop).
- **No scrollbars** anywhere (content still scrolls).
- **Silent reload**: updates happen in place, with no entrance animations.
- **Live simulator** replaying the fallback through the same rules, with
  start/pause/step/reset and four speeds.
- **Rules playground** and a **configurable alert threshold** (1 000-20 000 B)
  that re-classifies the demo instantly.
- **Alerts explorer** with search, reason filter, sort, JSON/CSV export.
- **Account panel** with profile, appearance, notifications, behaviour,
  backup/import, reset and clear-data controls.
- **Command palette** (`Ctrl K`) and keyboard shortcuts.

## Privacy

Public data is still personal data. This project shows **aggregates only**:

- editor handles are hashed (`sha2`) and used only for distinct counts -- never
  printed, stored or grouped in the output;
- the fallback response is anonymised (`editor-1a2b3c` pseudonyms);
- only public fields are used (title, sizes, timestamp, revision id);
- a descriptive User-Agent is sent and the source is polled once a minute;
- the website has no telemetry and loads nothing from the network.

See [`docs/ETHICS.md`](docs/ETHICS.md) for the full table of what is stored vs
printed.

## Problems solved

| Problem | Solution |
|---|---|
| NiFi attributes are strings, JSON numbers are not | Declare the wire schema as strings, cast right after `from_json` |
| Overlapping filter rules could duplicate records | Helper booleans + a **single** `alerts` route expression |
| A producer bug could flood the console | Spark re-applies the rules defensively (`clean_alerts`) |
| Window results printed more than once | Watermark + `append` mode: a window prints once, when closed |
| Restart would replay everything | Checkpoint locations keep the committed Kafka offsets |
| No internet during the demo | Fallback branch fed by `GetFile` -- only the live call is replaced |
| API changed shape | The explicit schema fails visibly instead of silently |
| Editor handles are personal data | Hash for counting, drop before aggregation/output |

## Releases

- **v1.0.0** -- first complete release: NiFi flow generator + template, Kafka
  scripts, Spark streaming job with windowed aggregation, fallback data,
  93 tests, full docs and the control room dashboard.
- Unreleased ideas: a second Kafka topic for dead letters, Grafana/console
  sink, multi-broker profile.

See [`CHANGELOG.md`](CHANGELOG.md).

## Credits

- Data: Wikipedia recent-changes API, Wikimedia Foundation (CC BY-SA content).
- Tools: Apache NiFi, Apache Kafka, Apache Spark, PySpark.
- Built for the **Selected Topics** course project, topic 7.
- Project by **Ahmed Abobakr** (`Ahmedbakr78`) · see also
  [`docs/COVER_SHEET.md`](docs/COVER_SHEET.md).

<div align="center">

**[Website](website/index.html)** · **[Architecture](docs/ARCHITECTURE.md)** · **[Test evidence](docs/TEST_EVIDENCE.md)** · **[Presentation](docs/PRESENTATION.md)**

AGPL-3.0 licensed -- see [`LICENSE`](LICENSE).

</div>
