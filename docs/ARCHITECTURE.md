<!-- احمد ابوبكر حنفى عبدالخالق -->
# Architecture

The pipeline moves one record at a time from a public API to a readable console
aggregate. Every stage does one job, and the same alert rules are implemented
in NiFi (before Kafka), Spark (defensively, after Kafka) and the website demo.

```mermaid
flowchart LR
    S[("Public source<br/>MediaWiki recent changes API")]:::src
    F[["Saved fallback<br/>data/fallback_recentchanges.json"]]:::fb
    N["Apache NiFi 1.28.1<br/>InvokeHTTP / GetFile<br/>SplitJson · EvaluateJsonPath<br/>UpdateAttribute · RouteOnAttribute<br/>AttributesToJSON"]
    K[("Apache Kafka<br/>topic: wiki-deletions<br/>one JSON record per message")]
    SP["Apache Spark 3.5.1<br/>Structured Streaming<br/>from_json + explicit schema<br/>clean_alerts · window(5 min)<br/>watermark 10 min · top-N"]
    C["Console<br/>top pages per window<br/>window summary"]

    S --> N
    F -. "replaces only the live call" .-> N
    N -->|"alerts only"| K
    K --> SP
    SP --> C

    classDef src fill:#eef2ff,stroke:#6366f1,color:#1e1b4b;
    classDef fb fill:#f8fafc,stroke:#94a3b8,stroke-dasharray:4 3,color:#334155;
```

A rendered copy that works without a Mermaid renderer lives in
[`diagrams/architecture.svg`](diagrams/architecture.svg).

## 1. System context

The system is one local machine (or one laptop plus the public internet):

<img src="diagrams/deployment.svg" alt="Local deployment: NiFi, Kafka, Spark, dashboard, and the public API" width="100%">

- **Only one call leaves the machine**: the HTTPS GET to the MediaWiki API.
  Everything else is local.
- There is no server, no database, no managed service and no account.
- The dashboard is a static page; it does not talk to the pipeline.

## 2. Components

| Stage | Technology | Responsibility | Where |
|---|---|---|---|
| Ingest | Apache NiFi 1.28.1 | Poll the API, split the response into one flowfile per change, extract attributes | `nifi/` |
| Filter | NiFi `RouteOnAttribute` | Apply the three alert rules, keep alerts, drop the rest | `nifi/build_template.py` |
| Transport | Apache Kafka | Durable, replayable buffer; one topic; one JSON record per message | `kafka/` |
| Process | Apache Spark 3.5.1 | Parse with an explicit schema, re-check rules, windowed aggregation, console output | `spark/` |
| Present | Static dashboard | Explain and replay the pipeline with the same rules | `website/` |

### Responsibility boundaries

| Boundary | Contract | Enforced by |
|---|---|---|
| Source -> NiFi | MediaWiki JSON (`query.recentchanges[]`) | `EvaluateJsonPath` + explicit fields |
| NiFi -> Kafka | One JSON object, all-string values, fields in [DATA_DICTIONARY.md](DATA_DICTIONARY.md) | `AttributesToJSON` + Spark schema |
| Kafka -> Spark | Same object, at-least-once delivery | Checkpoints + re-check |
| Spark -> console | Per-page ranking and window summary | `--top-n`, append mode |

## 3. One record, end to end

<img src="diagrams/pipeline-sequence.svg" alt="Sequence: source, NiFi, Kafka, Spark, console" width="100%">

```mermaid
sequenceDiagram
    autonumber
    participant S as Public source
    participant N as NiFi
    participant K as Kafka
    participant SP as Spark
    participant C as Console
    S->>N: GET recent changes (every 60 s)
    N->>N: SplitJson: one flowfile per change
    N->>N: delta = newlen - oldlen, route the 3 rules
    N->>K: publish alert JSON (kept only)
    K->>SP: readStream wiki-deletions
    SP->>SP: schema, clean, re-check, hash editor
    SP->>SP: window(5 min) + watermark(10 min)
    SP->>C: top pages per window (once, final)
```

The exact message shape at each step is in
[`DATA_DICTIONARY.md`](DATA_DICTIONARY.md).

## 4. NiFi flow

<img src="diagrams/nifi-flow.svg" alt="NiFi processor graph" width="100%">

Live `InvokeHTTP` and the saved-response `GetFile` both feed the same
`SplitJson`; the filter is a single `RouteOnAttribute` expression built from
three helper booleans, so a kept record is routed exactly once.

- 11 processors, 10 connections.
- Two `UpdateAttribute` stages because EL cannot see attributes created in the
  same processor.
- Every failure relationship ends in `LogAttribute - errors` (dead letter).
- `PublishKafka_2_6` uses `acks=all`.
- Back-pressure is a queue property; it was measured with a threshold of 10.

Details and properties: [`nifi/README.md`](../nifi/README.md),
[`TEST_EVIDENCE.md`](TEST_EVIDENCE.md).

## 5. Kafka

One topic, `wiki-deletions`, three partitions, replication 1, one broker.

```mermaid
flowchart LR
    P["NiFi PublishKafka_2_6<br/>acks=all"] --> T[("wiki-deletions<br/>3 partitions")]
    T --> C1["Spark consumer group<br/>readStream"]
    T --> C2["Console consumer<br/>debug / demo"]
```

- The topic is the **only** coupling between producer and consumer: each can
  restart alone.
- Offsets are committed by Spark through the checkpoint, not manually.
- `kafka/consume.sh` and `kafka/produce-sample.sh` make the topic inspectable
  without the full pipeline.

## 6. Spark job

<img src="diagrams/spark-internals.svg" alt="Spark job internals" width="100%">

```mermaid
flowchart LR
    K["Kafka<br/>wiki-deletions"] --> P["from_json(ALERT_SCHEMA)"]
    P --> CL["clean_alerts<br/>cast · validate · re-check rules"]
    CL --> WM["withWatermark(event_ts, 10 min)"]
    WM --> A1["groupBy(window(5 min), title)<br/>count · sum(-delta) · approx distinct editors"]
    WM --> A2["groupBy(window(5 min))<br/>count · sum · pages · editors"]
    A1 --> O1["append mode<br/>top-N pages per window"]
    A2 --> O2["append mode<br/>window summary"]
    O1 --> C["console"]
    O2 --> C
```

- `append` mode + watermark: a window is printed exactly once, after the
  watermark closes it.
- Three checkpoint locations (`checkpoints/pages`, `checkpoints/totals`,
  `checkpoints/editors`) make a
  restart resume from the committed Kafka offsets.
- `startingOffsets=earliest` makes tests replayable; `latest` is for live demos.

### Restart semantics

```mermaid
stateDiagram-v2
    [*] --> Running
    Running --> Stopped: query.stop / kill
    Stopped --> Recovering: restart with the same checkpoint
    Recovering --> Running: offsets + state restored
    Running --> Running: micro-batch committed
    note right of Recovering
        At-least-once printing:
        a batch printed but not committed
        may print again. Counts are
        recomputed from state, so they
        stay correct.
    end note
```

Verified in [`TEST_EVIDENCE.md`](TEST_EVIDENCE.md): after a restart the query
continued at batch 5, not batch 0.

## 7. Alert rules

<img src="diagrams/rules-decision.svg" alt="Rule decision tree" width="100%">

| Rule | Condition | Why |
|---|---|---|
| `big-deletion` | `delta <= -5000` | The assignment rule: a single large removal |
| `page-blanked` | `newlen == 0` | Own rule: an emptied page is vandalism even when small |
| `mass-removal` | `>= 80 % removed AND delta <= -2000` | Own rule: targeted vandalism below the absolute threshold |

Priority: `big-deletion` > `page-blanked` > `mass-removal` (identical in
`spark/wiki_deletions_lib.py`, `nifi/build_template.py` and `website/app.js`).

**Why exactly one reason?** Each record must appear once in the ranking; a
record matching two rules must not be counted twice. One route expression and
one priority order guarantee it.

## 8. Data contracts

| Contract | Producer | Consumer | Failure if broken |
|---|---|---|---|
| Recent-change JSON | MediaWiki API | NiFi `EvaluateJsonPath` | Empty attributes -> routed as normal (visibly) |
| All-string wire fields | NiFi `AttributesToJSON` | Spark schema | `from_json` yields nulls -> filtered |
| Negative delta only | NiFi route + Spark re-check | Kafka / console | Record dropped |
| Event time UTC | API | Spark window | Wrong window -> visible in label |
| Hashed editor only | `clean_alerts` | Aggregates | Never printed; a test checks it |

The full field tables: [`DATA_DICTIONARY.md`](DATA_DICTIONARY.md).

## 9. Privacy design

```mermaid
flowchart LR
    U["user handle<br/>(public field)"] --> H["sha2(user, 256)"]
    H --> D["approx_count_distinct"]
    D --> A["aggregate: editors = 4"]
    U -. "never stored, never printed" .-> X(( ))
```

- Handles are used only as a hashed distinct key, then dropped.
- The fallback is pre-anonymised with unstored salted pseudonyms.
- Output contains counts, shares and page titles only.
- No telemetry anywhere; the dashboard loads nothing from the network.

Details: [`ETHICS.md`](ETHICS.md).

## 10. Failure modes

| Failure | Effect | Handling |
|---|---|---|
| API unreachable / changed | No live records | Switch to the fallback branch (same downstream) |
| Kafka down | NiFi publish fails | Failure relationship -> error LogAttribute; back-pressure queue; restart Spark when Kafka is back |
| Spark query stopped | Offsets stay in the checkpoint | Restart with the same `checkpointLocation`; duplicates are at-most-one micro-batch |
| Late records | Window already printed | Watermark (10 min) tolerates lateness; later records are dropped by Spark |
| Malformed JSON | Parse yields nulls | Rows with null title/sizes/timestamp are filtered before aggregation |
| Producer bug | Bad records in the topic | `clean_alerts` re-applies the rules |
| NiFi restart | Flow stopped | Template re-import/restart restores it; verified |

## 11. Design decisions

| # | Decision | Alternatives considered | Why this one |
|---|---|---|---|
| 1 | Filter in NiFi | Filter in Spark | Kafka carries only useful records; Spark still re-checks |
| 2 | One Kafka topic | Topic per stage | Assignment requirement; the topic is the natural boundary |
| 3 | Explicit schema | `inferSchema` | Inference scans the data and hides shape changes |
| 4 | Re-check rules in Spark | Trust the producer | Defence in depth, one line of code |
| 5 | Watermark + append | Update mode | Exactly one final print per window |
| 6 | Three checkpoints | One shared | Spark requires one per query |
| 7 | Fallback via `GetFile` | Mock the whole pipeline | Only the live call is replaced; the rest is real |
8 | Static dashboard, vanilla JS | React / build step | Zero dependencies, works offline, easy to grade |
| 9 | Hashed editor keys | Keep handles | Distinct counts without personal data |
| 10 | Generated NiFi template | Hand-edited XML | Spec and docs cannot drift; CI checks freshness |

## 12. Non-functional requirements

| Requirement | Target | How met |
|---|---|---|
| Reproducibility | Any machine, no services for tests | Offline suite; fallback data |
| Privacy | Aggregates only | Hashing, anonymised fallback |
| Observability | Every failure visible | Dead-letter LogAttribute, console summaries |
| Resilience | Restart without replay | Checkpoints |
| Portability | Linux/macOS/Windows+WSL2 | Bash scripts, JDK 21 |
| Documentation | One source of truth per fact | Generated template, data dictionary |

## 13. Where to read more

- [`DATA_DICTIONARY.md`](DATA_DICTIONARY.md) -- every field and file shape.
- [`DIAGRAMS.md`](DIAGRAMS.md) -- all diagrams in one index.
- [`GLOSSARY.md`](GLOSSARY.md) -- every term.
- [`FAQ.md`](FAQ.md) -- questions asked in reviews.
- [`PERFORMANCE.md`](PERFORMANCE.md) -- cost shape and scaling.
- [`SETUP.md`](SETUP.md) -- versions, ports, troubleshooting.
- [`TEST_EVIDENCE.md`](TEST_EVIDENCE.md) -- the executed runs.
