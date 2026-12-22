<!-- احمد ابوبكر حنفى عبدالخالق -->
<div align="center">

<img src="docs/logo.png" alt="Wikipedia Big Deletions Alert logo" width="120">

# Wikipedia Big Deletions Alert

### A real-time data pipeline: NiFi → Kafka → Spark Structured Streaming → console

**Selected Topic 7** · Real-Time Data Pipeline Projects · **Provided by Ahmed Abobakr**

[![Tests](https://img.shields.io/badge/tests-133%20passed-brightgreen)](#testing)
[![Apache NiFi](https://img.shields.io/badge/Apache%20NiFi-1.28.1-728da3)](https://nifi.apache.org/)
[![Apache Kafka](https://img.shields.io/badge/Apache%20Kafka-one%20local%20broker-231f20)](https://kafka.apache.org/)
[![Apache Spark](https://img.shields.io/badge/Apache%20Spark-3.5.1-e25a1c)](https://spark.apache.org/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776ab)](https://www.python.org/)
[![Privacy](https://img.shields.io/badge/privacy-aggregates%20only-7c5cff)](#privacy-and-ethics)
[![License](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

Detect edits that remove a large amount of text from Wikipedia -- candidates for
vandalism review -- and print a readable, windowed ranking in real time.

**[Live dashboard](https://ahmedbakr78.github.io/wikipedia-big-deletions-pipeline/)** · **[Website source](website/index.html)** · **[Architecture](docs/ARCHITECTURE.md)** · **[Test evidence](docs/TEST_EVIDENCE.md)** · **[Presentation](docs/PRESENTATION.md)** · **[Documentation index](docs/README.md)** · **[Releases](../../releases)**

Every course requirement, checked one by one:
[`docs/ASSIGNMENT_CHECKLIST.md`](docs/ASSIGNMENT_CHECKLIST.md).

</div>

---

## Table of contents

- [At a glance](#at-a-glance)
- [Why this project](#why-this-project)
- [Architecture](#architecture)
- [One record, end to end](#one-record-end-to-end)
- [Alert rules](#alert-rules)
- [Quickstart](#quickstart)
- [Repository layout](#repository-layout)
- [Stage 1 -- NiFi: ingest and filter](#stage-1--nifi-ingest-and-filter)
- [Stage 2 -- Kafka: transport](#stage-2--kafka-transport)
- [Stage 3 -- Spark: process](#stage-3--spark-process)
- [The console output](#the-console-output)
- [Testing](#testing)
- [The control room website](#the-control-room-website)
- [Privacy and ethics](#privacy-and-ethics)
- [Performance and scaling](#performance-and-scaling)
- [Failure modes and resilience](#failure-modes-and-resilience)
- [Problems solved](#problems-solved)
- [FAQ](#faq)
- [Roadmap](#roadmap)
- [Releases](#releases)
- [Contributing](#contributing)
- [Security](#security)
- [Credits](#credits)
- [License](#license)

---

## At a glance

| | |
|---|---|
| **What** | A real-time pipeline that finds Wikipedia edits which delete large amounts of text and aggregates them per page and per 5-minute window |
| **Source** | MediaWiki recent-changes API -- public, no account, no API key |
| **Ingest & filter** | Apache NiFi 1.28.1 -- 11 processors, 18 connections |
| **Transport** | Apache Kafka -- topic `wiki-deletions`, 3 partitions, 1 broker |
| **Process** | Apache Spark 3.5.1 Structured Streaming -- watermark 10 min, 5-minute tumbling windows |
| **Present** | Console ranking + a dependency-free control-room dashboard |
| **Rules** | `big-deletion` · `page-blanked` · `mass-removal` (priority order) |
| **Saved data** | 159 998 anonymised real records → 429 alerts across 213 windows |
| **Tests** | The full offline suite -- no Java, Spark, NiFi or Kafka needed |
| **Privacy** | Aggregates only: handles are hashed in NiFi before Kafka and dropped in Spark |
| **License** | AGPL-3.0 |

---

## Why this project

Wikipedia is edited thousands of times per hour. Some edits are constructive,
some are vandalism that deletes whole sections. A human cannot watch the feed,
but a pipeline can:

1. **Ingest** the public recent-changes stream,
2. **keep only** edits that removed a suspicious amount of text,
3. **buffer** them durably in Kafka,
4. **aggregate** them in Spark over five-minute windows,

so a reviewer sees *which pages* are losing the most content *right now* --
instead of a raw firehose of every edit.

This repository is the complete project: the NiFi flow, the Kafka setup, the
Spark job, the tests, the documentation, and a dashboard that replays the whole
pipeline in the browser with the same rules.

### What makes it more than a tutorial

| Decision | Why it matters |
|---|---|
| The filter runs **in NiFi, before Kafka** | The topic carries only records someone needs; downstream is cheap |
| Spark **re-checks the rules** anyway | A producer bug or a hand-written message cannot flood the console |
| **Three rules**, not one | Vandalism is not only "more than 5 000 bytes" |
| **Watermark + append mode** | Each window is printed exactly once, never half-finished |
| **Checkpoints** | A restart resumes at the same Kafka offset instead of replaying |
| A **fallback branch** | The demo survives no internet, an API change, or a rate limit |
| The **same rules in three places** | NiFi, Spark and the website are pinned equal by tests |

---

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

| Stage | Tool | Job | Code |
|---|---|---|---|
| Ingest & filter | Apache NiFi 1.28.1 | Poll the API, one flowfile per change, apply the rules | [`nifi/`](nifi/) |
| Transport | Apache Kafka | One topic, one JSON record per message, replayable | [`kafka/`](kafka/) |
| Process | Apache Spark 3.5.1 | Explicit schema, defensive re-check, 5-min windowed aggregation | [`spark/`](spark/) |
| Present | Console (+ website) | Top affected pages per window, readable output | [`spark/`](spark/) · [`website/`](website/) |

### Design principles

- **One job per stage.** NiFi ingests and filters, Kafka transports, Spark
  aggregates, the console presents. Nothing does two jobs.
- **The pipeline is the product.** Every stage can run alone: NiFi without
  Spark, Spark without NiFi (`--replay`), the website without any of them.
- **Fail visibly, never silently.** An explicit schema, a dead-letter
  `LogAttribute` for every error relationship, and a re-check in Spark.
- **Privacy by construction.** NiFi hashes handles before Kafka, and Spark
  drops the key before anything is printed or stored.
- **The docs are generated from the same facts as the code.** The NiFi
  template is generated from a declarative spec and CI fails if it is stale.

---

## One record, end to end

<img src="docs/diagrams/data-flow.svg" alt="One record: raw JSON -> delta -> rules -> Kafka message -> Spark aggregation" width="100%">

<img src="docs/diagrams/pipeline-sequence.svg" alt="Sequence: source -> NiFi -> Kafka -> Spark -> console" width="100%">

A raw recent change from the API looks like this (trimmed):

```json
{"type":"edit","title":"Cloud computing","oldlen":48210,"newlen":41500,
 "timestamp":"2026-12-08T21:40:12Z","revid":1390300001,"user":"editor-3f2a91"}
```

NiFi computes `delta = newlen - oldlen = -6710`, applies the rules, and
publishes one JSON object per kept record:

```json
{"title":"Cloud computing","user_key":"78c4732351a111a7af556153fe4faedf7a2fd7ec0134d52465270d3a37aa66d5","oldlen":"48210","newlen":"41500",
 "delta":"-6710","revid":"1390300001","eventtime":"2026-12-08T21:40:00Z","reason":"big-deletion"}
```

The handle is already a SHA-256 key here: NiFi hashes it before publishing, so
Kafka never carries the handle itself. Spark reads the message with an explicit
schema, uses the key only for distinct counting, aggregates per page and per
window, and prints the ranking.

> **Why all values are strings:** NiFi attributes are strings, and FlowFile
> content built by `AttributesToJSON` inherits that. Instead of pretending
> otherwise, the wire format is declared as strings and Spark casts right after
> `from_json` -- one visible, testable boundary.

---

## Alert rules

`delta = newlen - oldlen` (negative = text removed). Rules are applied in this
priority order, identically in NiFi, Spark and the website demo:

| Priority | Rule | Condition | Example |
|---|---|---|---|
| 1 | `big-deletion` | `delta <= -5000` | 48 210 → 41 500 B (-6 710) |
| 2 | `page-blanked` | `newlen == 0` | 1 200 → 0 B |
| 3 | `mass-removal` | `>= 80 % removed` **and** `delta <= -2000` | 4 000 → 700 B (-82.5 %, -3 300) |

<img src="docs/diagrams/rules-decision.svg" alt="Decision tree of the three alert rules" width="100%">

### Why three rules?

- **`big-deletion`** is the assignment rule: one edit removing 5 000 bytes or
  more. It is inclusive at the boundary -- exactly `-5000` is kept.
- **`page-blanked`** catches the strongest vandalism signal even on a tiny
  page: the page was emptied (`newlen = 0`).
- **`mass-removal`** catches targeted vandalism that never reaches the absolute
  threshold: a 3 000-byte page losing 2 500 bytes is 83 % gone, but only an
  own rule sees it.

The priority order guarantees **exactly one reason per record** -- a blanked
page that also lost 9 000 bytes is reported once, as `big-deletion`.

**Why 5 000 bytes?** It is the assignment's example, and the saved data supports
it: of the 159 998 records, a 1 000 B cutoff keeps 1 532, 2 500 keeps 704, **5 000
keeps 429**, 10 000 keeps 242 and 20 000 keeps 174. 5 000 is where routine
copy-editing stops firing while a section wipe still does -- and the own rules
catch what it misses (16 mass removals at this cutoff). The dashboard's
threshold-sensitivity chart recomputes this live, so the choice is inspectable
rather than arbitrary.

### Boundary behaviour (pinned by tests)

| oldlen | newlen | delta | Decision |
|---|---|---|---|
| 10 000 | 5 000 | -5 000 | **keep** -- `big-deletion` (inclusive) |
| 10 000 | 5 001 | -4 999 | drop |
| 1 000 | 0 | -1 000 | **keep** -- `page-blanked` |
| 4 000 | 700 | -3 300 | **keep** -- `mass-removal` |
| 4 000 | 900 | -3 100 | drop -- 77.5 % is below 80 % |

### One rule set, three implementations

| Where | File | Why |
|---|---|---|
| NiFi (before Kafka) | [`nifi/build_template.py`](nifi/build_template.py) | Filter early: the topic stays clean |
| Spark (after Kafka) | [`spark/wiki_deletions_lib.py`](spark/wiki_deletions_lib.py) | Defensive re-check |
| Website demo | [`website/app.js`](website/app.js) | Explains the same logic interactively |

[`tests/test_rules.py`](tests/test_rules.py) and
[`tests/test_website.py`](tests/test_website.py) pin them equal -- the website
rules are executed with Node and compared with the Python rules on every demo
record and the hand-checked sample.

---

## Quickstart

**Prerequisites:** JDK 21, NiFi 1.28.1, one Kafka broker, Spark 3.5.1, Python 3.

### One command (auto-detects local installs)

```bash
./run.sh status     # what was found: Java, Spark, Kafka, NiFi, broker, API
./run.sh all        # tests + real Spark replay (needs no services)
./run.sh kafka      # start a local broker if needed
./run.sh topic      # create wiki-deletions
./run.sh nifi       # deploy + start the NiFi flow (NIFI_PASSWORD required)
./run.sh consume    # check what NiFi published
./run.sh stream     # Spark Structured Streaming
./run.sh demo 60    # unattended: produce samples, stream 60 s, print the result
./run.sh website    # the dashboard on http://localhost:8080/website/
./run.sh share      # the same dashboard + a public Cloudflare link
```

`./run.sh --help` lists every command and the environment variables
(`JAVA_HOME`, `SPARK_HOME`, `KAFKA_HOME`, `NIFI_HOME`, `KAFKA_BROKERS`,
`NIFI_URL`, `NIFI_USER`, `NIFI_PASSWORD`, `SPARK_PACKAGE`).

| Command | What it does |
|---|---|
| `test` | Offline test suite (no Java, Kafka, Spark or NiFi needed) |
| `replay` | The real Spark job offline on the saved fallback response |
| `kafka` | Start a local Kafka broker (KRaft) if it is not already running |
| `topic` | Create the `wiki-deletions` topic |
| `topics` | List the Kafka topics |
| `reset-topic` | Delete and recreate `wiki-deletions` (empty) |
| `produce` | Send the 12 sample alert messages |
| `consume` | Print the Kafka topic from the beginning |
| `stream` | Run Spark Structured Streaming against Kafka |
| `spark-reset` | Remove Spark checkpoints (start from scratch) |
| `demo [s]` | Unattended run: produce samples, stream for `s` seconds, show output |
| `logs [x]` | Show the last demo console (or another `.run` log file) |
| `nifi` | Deploy the NiFi flow (reuses it; `--reset` recreates it) |
| `nifi-status` | Show the deployed NiFi flow status |
| `nifi-stop` | Stop the deployed NiFi flow |
| `website [port]` | Serve the dashboard (default `http://localhost:8080/website/`, this machine only) |
| `share [port]` | Serve it and print a public Cloudflare link to send to friends |
| `stop-app [port]` | Stop the dashboard, the tunnel and the bridge; free the port |
| `open [x]` | Open a local link: `files`, `app`, `nifi`, `spark`, `github` |
| `all` | `test` + `replay` -- everything that needs no services |
| `full` | `kafka` + `topic` + `nifi` + `stream` -- the whole pipeline |
| `links` | Print every local URL (dashboard, files, NiFi, Spark, Kafka) |
| `version` | Print the tool versions |
| `doctor` | Check the local setup |
| `status` | Which tools were found and what is running |
| `stop` | Stop Spark, NiFi and Kafka if they are running |
| `clean` | Remove caches, checkpoints and temporary logs |

To show the dashboard to someone else, `./run.sh share` serves it and opens
a Cloudflare quick tunnel, printing a public
`https://<random>.trycloudflare.com` link. The link lives only while the
command runs (Ctrl+C closes the app and the tunnel). The live Wikipedia
source works through it; the local Kafka bridge does not.

### Manual

```bash
# 0) tests -- no Java needed
pip install -r requirements-dev.txt
python3 -m pytest tests -q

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

### The 30-second demo (no services at all)

```bash
./run.sh all          # tests + a real Spark replay of the saved response
make website          # open http://localhost:8080/website/ and press Start
```

---

## Repository layout

<img src="docs/diagrams/repo-map.svg" alt="Repository map: pipeline, product and tooling folders" width="100%">

```
.
├── README.md                        # this file -- the whole project
├── run.sh                           # one command for every stage
├── Makefile                         # test / verify / website / clean shortcuts
├── LICENSE                          # AGPL-3.0
├── CHANGELOG.md                     # Keep a Changelog format
├── CONTRIBUTING.md  SECURITY.md      # how to contribute, how to report issues
├── index.html  .nojekyll             # GitHub Pages redirect to website/
├── data/
│   ├── fallback_recentchanges.json   # 159 998 real saved API records (anonymised)
│   ├── sample_known_records.json     # 20 hand-checked filter cases
│   └── expected_counts.json         # expected aggregation of the fallback
├── nifi/
│   ├── build_template.py            # declarative flow spec -> XML
│   ├── wiki-deletions-flow.xml      # the generated NiFi template
│   ├── wiki-deletions-flow.json     # exported live flow definition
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
├── tests/                           # the offline suite, no Java needed
├── docs/
│   ├── ARCHITECTURE.md              # deeper architecture notes
│   ├── APP_GUIDE.md                 # every dashboard feature and control
│   ├── ASSIGNMENT_CHECKLIST.md      # every course requirement, mapped
│   ├── DATA_DICTIONARY.md           # every field and saved file shape
│   ├── DIAGRAMS.md                  # index of every diagram
│   ├── FAQ.md                       # questions asked in reviews
│   ├── GLOSSARY.md                  # every project term
│   ├── PERFORMANCE.md               # cost shape, tuning and scaling
│   ├── ROADMAP.md                   # shipped, next and non-goals
│   ├── SETUP.md                     # every tool, version and port
│   ├── TEST_EVIDENCE.md             # the six checklist tests, executed
│   ├── DEMO_SCRIPT.md               # a 5-minute live demo, in order
│   ├── PRESENTATION.md              # slide-by-slide outline + questions
│   ├── ETHICS.md                    # what is stored vs printed
│   ├── COVER_SHEET.md               # course cover sheet
│   ├── evidence/                    # captured real-run outputs
│   ├── diagrams/                    # SVG diagrams (no renderer needed)
│   └── screenshots/                 # dashboard and NiFi canvas
├── website/                         # the control room dashboard
└── .github/workflows/ci.yml         # offline tests + template check + compile
```

---

## Stage 1 -- NiFi: ingest and filter

**File:** [`nifi/build_template.py`](nifi/build_template.py) generates
[`nifi/wiki-deletions-flow.xml`](nifi/wiki-deletions-flow.xml).
**What runs:** 11 processors, 18 connections.

<img src="docs/diagrams/nifi-flow.svg" alt="NiFi processor graph" width="100%">

```bash
python3 nifi/build_template.py --check   # CI fails if the XML is stale
```

The flow is generated from a short declarative spec, so the XML and the docs
cannot drift apart.

### Processors

| Processor | Key properties |
|---|---|
| `InvokeHTTP` | GET, recent-changes URL, descriptive User-Agent, 60 s timer |
| `GetFile` | `./fallback`, `fallback_recentchanges\.json` (file consumed) |
| `SplitJson` | `$.query.recentchanges[*]` -- one flowfile per change |
| `EvaluateJsonPath` | `title`, `oldlen`, `newlen`, `user`, `revid`, `eventtime` |
| `UpdateAttribute` (delta) | `delta = ${newlen:minus(${oldlen})}`, helper booleans |
| `UpdateAttribute` (classify) | `reason` from the helper booleans |
| `RouteOnAttribute` | `alerts = ${delta:le(-5000):or(${massRemoval}):or(${blanked})}` |
| `AttributesToJSON` | one JSON object as flowfile content |
| `PublishKafka_2_6` | `bootstrap.servers=localhost:9092`, `topic=wiki-deletions`, `acks=all` |
| `LogAttribute` published | the alert path is logged |
| `LogAttribute` normal | dropped records are logged, not silently discarded |
| `LogAttribute` errors | every failure relationship ends here (dead letter) |

### Details that matter

- **Two `UpdateAttribute` stages.** Expression language cannot see attributes
  created by the same processor, so `delta` and the helper booleans are
  computed first and `reason` in a second stage. This was found by a test.
- **One route expression.** The three rules are combined into a single
  `alerts` route, so a record matching two rules is routed exactly once.
- **The fallback feeds the same `SplitJson`.** The saved response replaces
  only the live HTTP call -- everything downstream is identical.
- **Error relationships are not auto-terminated.** `InvokeHTTP` Retry /
  No Retry / Failure, `SplitJson` failure, `EvaluateJsonPath` failure,
  `AttributesToJSON` failure and `PublishKafka` failure all go to a
  `LogAttribute - errors`. Nothing disappears silently.
- **Back-pressure.** With the downstream stopped and a queue threshold of 10,
  NiFi stops scheduling upstream instead of dropping data or growing the
  queue forever -- demonstrated in [`docs/TEST_EVIDENCE.md`](docs/TEST_EVIDENCE.md).

---

## Stage 2 -- Kafka: transport

One topic, one JSON record per message, replayable at any time.

```bash
kafka-topics.sh --bootstrap-server localhost:9092 \
  --create --topic wiki-deletions --partitions 3 --replication-factor 1

kafka-console-consumer.sh --bootstrap-server localhost:9092 \
  --topic wiki-deletions --from-beginning
```

| Thing | Value | Why |
|---|---|---|
| Topic | `wiki-deletions` | One topic per project, as the assignment requires |
| Partitions | 3 | Room to grow; one consumer group still sees every record |
| Replication | 1 | One local broker |
| Message | one JSON object | Easy to inspect, replay and test |
| Ordering | none needed | Windows are computed from event time, not arrival order |

[`kafka/consume.sh`](kafka/consume.sh) pretty-prints each message;
[`kafka/produce-sample.sh`](kafka/produce-sample.sh) sends 12 sample alerts so
Spark can be tested without NiFi.

---

## Stage 3 -- Spark: process

```bash
spark-submit --master 'local[*]' \
  --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1 \
  spark/wiki_deletions_stream.py
```

<img src="docs/diagrams/spark-internals.svg" alt="Spark job internals: schema, clean, watermark, three windowed aggregations, checkpoints" width="100%">

What the job does:

1. `readStream.format("kafka")` on `wiki-deletions`.
2. `from_json` with an **explicit schema** (all wire fields are strings).
3. Cast, validate, **re-apply the rules** defensively, hash the one-way editor key again.
4. `withWatermark("event_ts", "10 minutes")`.
5. Three windowed aggregations (5-minute tumbling windows):

```mermaid
flowchart LR
    K["Kafka<br/>wiki-deletions"] --> P["from_json(ALERT_SCHEMA)"]
    P --> CL["clean_alerts<br/>cast · validate · re-check rules"]
    CL --> WM["withWatermark(event_ts, 10 min)"]
    WM --> A1["groupBy(window(5 min), title)<br/>count · sum(-delta) · approx distinct editors"]
    WM --> A2["groupBy(window(5 min))<br/>count · sum · pages · editors"]
    WM --> A3["groupBy(window(5 min), editor_key)<br/>count · sum · pages"]
    A1 --> O1["append mode<br/>top-N pages per window"]
    A2 --> O2["append mode<br/>window summary"]
    A3 --> O3["append mode<br/>editor summary (counts only)"]
    O1 --> C["console"]
    O2 --> C
    O3 --> C
```

### The wire schema

| Field | Type on the wire | Cast to | Use |
|---|---|---|---|
| `title` | string | string | Grouping, top-pages ranking |
| `oldlen`, `newlen`, `delta` | string | long | Rules and bytes removed |
| `revid` | string | string | Traceability |
| `eventtime` | string | timestamp | Window assignment, watermark |
| `reason` | string | string | Informational -- Spark re-derives it |
| `user_key` | string | hashed again | **Only** a distinct count; never printed |

### Windowing and the watermark

- Events carry the Wikipedia edit timestamp (event time), not the arrival time.
- A **10-minute watermark** tolerates late records; anything later is dropped
  by Spark, as documented. For the fallback file use `./run.sh stream --backup`
  (2-hour watermark): NiFi publishes it newest-first over several micro-batches.
- NiFi polls overlapping windows, so Kafka delivery is at-least-once. Spark
  counts each edit once: **de-duplication on `revid`** within the watermark.
- **Append mode** means a window is printed exactly once, when the watermark
  passes its end -- never as a partial result.
- The window label is converted back to UTC before printing, so console,
  Kafka and NiFi all show the same time.

### Checkpoints and restart

Three checkpoint locations (`checkpoints/pages`, `checkpoints/totals`,
`checkpoints/editors`) store the committed Kafka offsets and the window state. A restart resumes from the same
batch instead of replaying the topic. Printing is at-least-once: a micro-batch
printed but not committed before a kill prints again -- the aggregate itself is
recomputed from state, so the counts stay correct.

### Every command-line option

| Option | Default | Meaning |
|---|---|---|
| `--master` | (spark-submit) | e.g. `local[*]` |
| `--brokers` | `localhost:9092` | Kafka bootstrap servers |
| `--topic` | `wiki-deletions` | Topic to subscribe to |
| `--starting-offsets` | `earliest` | `earliest` replays; `latest` for live demos |
| `--threshold` | `5000` | Big-deletion cutoff in bytes |
| `--window` | `5 minutes` | Tumbling window |
| `--watermark` | `10 minutes` | Late-data tolerance |
| `--top-n` | `10` | Pages per window |
| `--trigger` | `10 seconds` | Micro-batch interval |
| `--max-offsets-per-trigger` | `10000` | Cap records per micro-batch (`0` = no cap) |
| `--shuffle-partitions` | `4` | Shuffle partitions for the windowed aggregations |
| `--checkpoint-root` | `./checkpoints` | Parent of the checkpoint dirs |
| `--replay` | -- | Run the same aggregations in batch on a saved response |
| `--json` | off | With `--replay`: also print the aggregate as JSON |

`--replay` is the offline mode: no Kafka, no NiFi, same rules and the same
aggregation code.

---

## The console output

```
 WIKI BIG-DELETIONS  |  page ranking  |  batch 12
 ==============================================================================
 WINDOW 21:40-21:45 UTC
 ------------------------------------------------------------------------------
   #  PAGE                                           EDITS    REMOVED  EDITORS
   1  Cloud computing                                    2    40.2 KB        2
   2  Open-source software                               1    11.6 KB        1
   3  Apache Spark                                       1    11.5 KB        1
 ------------------------------------------------------------------------------
     window total: 5 alerts · 74.6 KB removed · 4 pages · 4 editors
```

- One block per closed window, ranked by bytes removed.
- `EDITORS` is a distinct count of one-way editor keys -- never a handle itself.
- A final summary line per window makes totals easy to check against
  [`data/expected_counts.json`](data/expected_counts.json).

---

## Testing

```bash
python3 -m pytest tests -q      # the offline suite
./scripts/verify_all.sh         # tests + template freshness + compile + website
```

| Area | What is proven | File |
|---|---|---|
| Rules | Parsing, thresholds, priority, boundary cases (-5000 keeps, -4999 drops) | `tests/test_rules.py` |
| Known sample | 20 hand-checked records route to the expected branch | `data/sample_known_records.json` |
| Fallback counts | 159 998 records → 429 kept / 159 569 dropped / 0 malformed | `data/expected_counts.json` |
| NiFi template | Valid XML, processors, EL rules, topic, source URL, fallback wiring | `tests/test_flow_template.py` |
| Spark contracts | Kafka readStream, explicit schema, watermark + window, checkpoint, append mode, privacy hashing, multiLine replay | `tests/test_spark_contract.py` |
| Website | No external assets, themes, hidden scrollbars, responsive drawer, icons defined, JS rules == Python rules on every case | `tests/test_website.py` |

<img src="docs/diagrams/test-strategy.svg" alt="Test strategy: 133 automated checks across four files plus six executed checklist runs" width="100%">

### Really executed (JDK 21 · NiFi 1.28.1 · Kafka 3.9.1 · Spark 3.5.1)

> The captured runs below used an earlier 1 522-record fallback; the current
> 159 998-record file produces 429 alerts across 213 windows (pinned by
> `data/expected_counts.json`). The pipeline behaviour is identical.

| Run | Result | Evidence |
|---|---|---|
| NiFi fallback pass | 1 522 records → **22 alerts + 1 500 normal** | queue stats |
| Kafka | exactly 22 messages from one pass (20 big-deletion + 2 mass-removal) | [`nifi-to-kafka-messages.jsonl`](docs/evidence/nifi-to-kafka-messages.jsonl) |
| Spark replay | exit 0, **429 alerts / 213 windows**, matches `expected_counts.json` | [`spark-replay-console.txt`](docs/evidence/spark-replay-console.txt) |
| Full chain | NiFi → Kafka → Spark streaming printed the window ranking | [`spark-from-nifi-console.txt`](docs/evidence/spark-from-nifi-console.txt) |
| Streaming | Windows print **only after the watermark closes them** | [`spark-streaming-run1.txt`](docs/evidence/spark-streaming-run1.txt) |
| Restart (Spark) | resumed at **batch 5**, not 0 | [`spark-streaming-restart.txt`](docs/evidence/spark-streaming-restart.txt) |
| Restart (NiFi) | flow restored, 0 queued | [`nifi-restart.json`](docs/evidence/nifi-restart.json) |
| Back-pressure | alerts queue capped at exactly **10** | [`backpressure.json`](docs/evidence/backpressure.json) |

The six manual checklist tests (source, filter, Kafka, end-to-end, restart,
back-pressure) are documented one by one with commands, expected results and
screenshot checklists in [`docs/TEST_EVIDENCE.md`](docs/TEST_EVIDENCE.md).

---

## The control room website

A dependency-free dashboard in `website/`: open `index.html` -- no build, no
server, no network.

<p>
<img src="docs/screenshots/website-overview-dark.jpeg" alt="Dashboard overview in dark mode" width="49%">
<img src="docs/screenshots/website-overview-light.jpeg" alt="Dashboard overview in light mode" width="49%">
</p>
<p>
<img src="docs/screenshots/website-live-pipeline.jpeg" alt="Live pipeline view with console and window analytics" width="49%">
<img src="docs/screenshots/nifi-canvas-live.jpeg" alt="The running NiFi canvas" width="49%">
</p>

The dashboard is live at
**[ahmedbakr78.github.io/wikipedia-big-deletions-pipeline](https://ahmedbakr78.github.io/wikipedia-big-deletions-pipeline/)**.

- **Themes**: light / dark / system, high contrast, quick presets (midnight,
  ocean, paper, sunset, forest, rose), seven accents plus a custom colour,
  instant theme switching, corner styles, interface or monospace font,
  density and font scale.
- **Mobile ready**: the sidebar becomes a drawer below 960 px (edge swipe
  opens it, swipe left closes it) and a bottom navigation appears (hideable);
  tables turn into stacked cards below 640 px, dialogs become bottom sheets,
  every control keeps a 44 px touch target, the layout honours notches with
  `env(safe-area-inset-*)`, and inputs use 16 px text so iOS never zooms on
  focus.
- **Installable PWA**: web manifest, 192/512 PNG icons, a maskable icon, an
  apple-touch icon, theme colour and an offline service worker -- "Add to
  Home screen" opens the full app without a browser chrome.
- **Every view works on a phone**: overview, live pipeline, alerts, data
  explorer, rules builder, features, account and docs, including the dialogs
  and the command palette.
- **No scrollbars** anywhere (content still scrolls).
- **Silent reload**: updates happen in place, with no entrance animations;
  theme changes are instant too.
- **Live simulator** replaying the fallback through the same rules, with
  start/pause/step/finish/reset and six speeds.
- **Rules playground** and a **configurable alert threshold** (1 000-20 000 B)
  that re-classifies the demo instantly, with a threshold-sensitivity chart.
- **Rules builder**: threshold presets with keep-counts, your own custom rules
  (minimum bytes, minimum percentage, blanked pages) that can be disabled,
  duplicated, reordered or deleted, per-rule hit stats, named rule profiles,
  a rule test bench fed by real records, and the visible priority order.
- **Console filters** (all / kept / dropped) with auto-scroll and
  show-dropped controls.
- **Alerts explorer** with search, reason filter, minimum removed bytes, page
  size, sort direction, a details dialog, and JSON/CSV export.
- **Account panel** with profile, appearance, notifications, behaviour,
  backup/import, full backup, diagnostics, install and reset controls --
  including a settings search, default view, 24-hour clock and session memory.
- **Remember last session**, console autoscroll, sound volume and a UTC clock.
- **Command palette** (`Ctrl K`) and keyboard shortcuts.

Every feature and control is documented in
[`docs/APP_GUIDE.md`](docs/APP_GUIDE.md).

---

## Privacy and ethics

Public data is still personal data. This project shows **aggregates only**:

| Data | Stored? | Printed? | Why |
|---|---|---|---|
| Page title | yes | yes (top pages) | The subject of the alert, public content |
| `oldlen`, `newlen`, `delta` | yes | aggregates + per page | The signal itself |
| Timestamp | yes | window labels | Windowing |
| Editor handle (`user`) | **no** | **no** | Hashed in NiFi before Kafka; the key is hashed again and dropped in Spark |
| IP address | never requested | no | Not a public field we need |
| Edit comment | not stored | no | Can contain personal data |
| Page id | stripped from the fallback | no | Not needed |

- Editor handles are hashed in NiFi (`hash('SHA-256')`) before Kafka, hashed
  again in Spark and used only for distinct counts.
- The fallback response is anonymised (`editor-1a2b3c` pseudonyms, salted,
  the salt not stored).
- Only public fields are used; a descriptive User-Agent is sent and the source
  is polled once a minute.
- The website has no telemetry and loads nothing from the network.
- Wikipedia content is CC BY-SA; the project only reads its public API.

[`docs/ETHICS.md`](docs/ETHICS.md) has the full table of what is stored vs
printed, and what the project deliberately does not do.

<img src="docs/diagrams/privacy-flow.svg" alt="Privacy flow: the handle is hashed in NiFi, never published, and only distinct counts are printed" width="100%">

---

## Performance and scaling

| Aspect | Today (local) | At scale |
|---|---|---|
| Source | Poll every 60 s, 500 changes | Event-stream subscription, more API shards |
| NiFi | One node, 11 processors | Cluster + back-pressure thresholds per queue |
| Kafka | 1 broker, 3 partitions | 3+ brokers, replication 2-3, more partitions |
| Spark | `local[*]` | Cluster mode, `--trigger` tuned to SLA |
| Windows | 5 min tumble, 10 min watermark | Wider windows for a dashboard, narrower for paging |
| State | 2 checkpoint dirs on disk | Durable object store (HDFS/S3) |
| Output | Console | Kafka sink, Grafana, Elastic, paging |

The important property is that the shape does not change: each stage is
independent and bounded, so scaling is "more of the same", not a rewrite.

---

## Failure modes and resilience

| Failure | Effect | Handling |
|---|---|---|
| API unreachable / changed | No live records | Fallback branch (same downstream) |
| Kafka down | NiFi publish fails | Failure relationship → error LogAttribute; back-pressure queue; restart Spark when Kafka is back |
| Spark query stopped | Offsets stay in the checkpoint | Restart with the same `checkpointLocation`; at-least-once printing explained |
| Late records | Window already printed | 10-minute watermark tolerates them; later records are dropped |
| Malformed JSON | Parse yields nulls | Rows with null title/sizes/timestamp are filtered before aggregation |
| Producer bug / manual message | Wrong records in the topic | Spark re-applies the rules (`clean_alerts`) |
| Duplicate route match | Same record twice | One combined route expression, one reason |
| NiFi restart | Flow stopped | Template + `nifi.sh restart` restores it; verified |

---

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
| Editor handles are personal data | Hash in NiFi before Kafka; count with the key and drop it in Spark |
| Errors vanished silently | Every failure relationship goes to a dead-letter `LogAttribute` |
| The template and docs drift apart | The XML is generated from one spec; CI checks it is fresh |

---

## FAQ

**Why filter in NiFi instead of Spark?**
So Kafka carries only records someone needs, and downstream is cheap. Spark
still re-checks -- defence in depth, not duplication for its own sake.

**What is a watermark, and why 10 minutes?**
It tells Spark how late an event may be. A window is printed once the
watermark passes its end. 10 minutes is twice the window, so ordinary API
jitter and out-of-order arrivals still land in the right window.

**Why `append` mode and not `update`?**
`update` would print a window many times with partial results. `append` prints
it once, final.

**What happens on restart?**
Checkpoints store offsets and window state; the query resumes at the same
batch. Printing is at-least-once, so a batch printed but not committed can
print again -- the counts stay correct.

**Why hash the editor handle?**
We only need distinct counts, and the handle is personal data. NiFi hashes it
before it reaches Kafka, Spark uses the key only for counting and drops it, so
no identifiable handle is ever stored in the pipeline or printed.

**Why three rules?**
The assignment rule catches large single deletions; blanked pages and mass
removals catch the cases the absolute threshold misses. Each has a concrete
example in [Alert rules](#alert-rules).

**Why `startingOffsets=earliest`?**
Repeatable tests and replays. Use `latest` for a live demo where old data
should not come back.

**Why is `delta` recomputed in Spark?**
A producer bug or a hand-written message may carry a wrong `delta`. One line of
defensive code keeps the console honest.

**Why the fallback branch?**
The demo survives no internet, an API change or a rate limit -- and the
downstream code path is identical, so the demo proves the real pipeline.

**What is back-pressure?**
A queue threshold that makes NiFi stop scheduling upstream instead of dropping
data or growing memory forever. Demonstrated with a threshold of 10.

**Does this identify vandals?**
No. It counts distinct editors per window; it never names or groups anyone.

---

## Roadmap

- **Shipped**: NiFi flow generator + template, Kafka scripts, Spark streaming
  job, fallback data, offline tests, full docs, control-room dashboard,
  one-command runner, dead-letter error path, real-run evidence.
- **Next**: a dead-letter Kafka topic for malformed records, a configurable
  rules file shared by all three implementations, Grafana/JSON console sink.
- **Ideas**: multi-broker Kafka profile, cluster-mode Spark, a replayable
  historical dataset, page-ranking history.

---

## The repository on GitHub

The project lives at
[`Ahmedbakr78/wikipedia-big-deletions-pipeline`](https://github.com/Ahmedbakr78/wikipedia-big-deletions-pipeline)
(**public**) with the dashboard published on
[GitHub Pages](https://ahmedbakr78.github.io/wikipedia-big-deletions-pipeline/).

- **About**: a real-time NiFi -> Kafka -> Spark pipeline with a privacy-first
  dashboard, offline tests and full docs.
- **Topics** (tags): `apache-kafka`, `apache-nifi`, `apache-spark`,
  `spark-structured-streaming`, `pyspark`, `data-engineering`, `data-pipeline`,
  `streaming`, `watermark`, `windowed-aggregation`, `wikipedia`, `mediawiki`,
  `dashboard`, `data-visualization`, `control-room`, `pwa`, `privacy`,
  `python`, `real-time`, `vanilla-javascript`.
- **Releases**: every milestone is tagged (`v1.x.y`) with notes; the latest is
  **v1.14.0** (perfect NiFi + the v1.14 dashboard). See the
  [releases page](../../releases).
- **CI**: `.github/workflows/ci.yml` runs the offline tests, the NiFi template
  check and the Python compile on every push.

---

## Releases

| Version | Date | What |
|---|---|---|
| [v1.14.0](../../releases/tag/v1.14.0) | 2026-12-13 | Perfect NiFi (rule bug, error routing, duplicate flow removed) + dashboard v1.14 |
| [v1.13.0](../../releases/tag/v1.13.0) | 2026-12-09 | 100 000-record sample, more live diagrams, repo + privacy maps |
| [v1.12.0](../../releases/tag/v1.12.0) | 2026-12-09 | Dashboard diagrams + 50 000-record real sample |
| [v1.11.0](../../releases/tag/v1.11.0) | 2026-12-09 | Real live data (Wikipedia API + Kafka bridge) |
| [v1.10.0](../../releases/tag/v1.10.0) | 2026-12-09 | Bigger, more real data (5 011 records) |
| [v1.9.2](../../releases/tag/v1.9.2) | 2026-12-09 | Sidebar cleanup |
| [v1.9.1](../../releases/tag/v1.9.1) | 2026-12-09 | Configurable aggregation window |
| [v1.9.0](../../releases/tag/v1.9.0) | 2026-12-09 | Every local link in the sidebar |
| [v1.8.0](../../releases/tag/v1.8.0) | 2026-12-09 | Clean NiFi canvas |
| [v1.7.0](../../releases/tag/v1.7.0) | 2026-12-09 | Full control from `run.sh` |
| [v1.6.1](../../releases/tag/v1.6.1) | 2026-12-09 | Local links in the runner |
| [v1.6.0](../../releases/tag/v1.6.0) | 2026-12-09 | Run everything |
| [v1.5.7](../../releases/tag/v1.5.7) | 2026-12-09 | Working NiFi UI button |
| [v1.5.6](../../releases/tag/v1.5.6) | 2026-12-09 | All local links |
| [v1.5.5](../../releases/tag/v1.5.5) | 2026-12-09 | Local files in their own tab |
| [v1.5.4](../../releases/tag/v1.5.4) | 2026-12-09 | Readable sidebar links |
| [v1.5.3](../../releases/tag/v1.5.3) | 2026-12-09 | Sidebar file links |
| [v1.5.2](../../releases/tag/v1.5.2) | 2026-12-09 | Modern speed dropdown |
| [v1.5.1](../../releases/tag/v1.5.1) | 2026-12-09 | Sidebar fixes: working collapse, cleaner drawer |
| [v1.5.0](../../releases/tag/v1.5.0) | 2026-12-09 | Perfect `run.sh`: every command, auto-detection, `stop` |
| [v1.4.0](../../releases/tag/v1.4.0) | 2026-12-09 | Perfect NiFi: dead-letter error path, `acks=all`, verified pass |
| [v1.3.0](../../releases/tag/v1.3.0) | 2026-12-09 | Bigger, more real data: 1 522 records from a 6 000-record live sample |
| [v1.2.0](../../releases/tag/v1.2.0) | 2026-12-09 | One-command runner, AGPL-3.0, polished control room |
| [v1.1.0](../../releases/tag/v1.1.0) | 2026-12-09 | The full pipeline, executed for real |
| [v1.0.0](../../releases/tag/v1.0.0) | 2026-12-08 | First complete release: pipeline, tests, docs, dashboard |

See [`CHANGELOG.md`](CHANGELOG.md) for the details, and the
[releases page](../../releases) for notes.

---

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). In short: run
`./scripts/verify_all.sh` before opening a pull request, keep the rules in
sync in all three implementations, and never commit real editor handles.

## Security

See [`SECURITY.md`](SECURITY.md) for how to report an issue privately. The
project reads only public data and stores nothing personal, but a report is
still welcome.

---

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
