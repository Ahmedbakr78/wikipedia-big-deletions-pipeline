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

## Components

| Stage | Technology | Responsibility | Where |
|---|---|---|---|
| Ingest | Apache NiFi 1.28.1 | Poll the API, split the response into one flowfile per change, extract attributes | `nifi/` |
| Filter | NiFi `RouteOnAttribute` | Apply the three alert rules, keep alerts, drop the rest | `nifi/build_template.py` |
| Transport | Apache Kafka | Durable, replayable buffer; one topic; one JSON record per message | `kafka/` |
| Process | Apache Spark 3.5.1 | Parse with an explicit schema, re-check rules, windowed aggregation, console output | `spark/` |
| Present | Static dashboard | Explain and replay the pipeline with the same rules | `website/` |

### NiFi flow

<img src="diagrams/nifi-flow.svg" alt="NiFi processor graph" width="100%">

Live `InvokeHTTP` and the saved-response `GetFile` both feed the same
`SplitJson`; the filter is a single `RouteOnAttribute` expression built from
three helper booleans, so a kept record is routed exactly once.

## Data model

The MediaWiki recent-change fields used are public and minimal:

| Field | Meaning | Used for |
|---|---|---|
| `title` | Page title | Grouping, top-pages ranking |
| `oldlen`, `newlen` | Page size before/after | `delta = newlen - oldlen`, the rules |
| `timestamp` | Edit time (UTC) | Window assignment, watermark |
| `revid` | Revision id | Traceability in the alert JSON |
| `user` | Editor handle | **Only** counted as a hashed distinct key; never printed |
| `type`, `ns`, `rcid` | Change metadata | Kept in the fallback for realism |

The Kafka wire format (one JSON object per message):

```json
{"title":"Cloud computing","user":"editor-3f2a91","oldlen":"48210","newlen":"41500",
 "delta":"-6710","revid":"1390300001","eventtime":"2026-12-08T21:40:00Z","reason":"big-deletion"}
```

All values are strings because NiFi attributes are strings; Spark declares the
explicit schema accordingly and casts after `from_json`.

## Alert rules

| Rule | Condition | Why |
|---|---|---|
| `big-deletion` | `delta <= -5000` | The assignment rule: a single large removal |
| `page-blanked` | `newlen == 0` | Own rule: an emptied page is vandalism even when small |
| `mass-removal` | `>= 80 % removed AND delta <= -2000` | Own rule: targeted vandalism below the absolute threshold |

Priority: `big-deletion` > `page-blanked` > `mass-removal` (identical in
`spark/wiki_deletions_lib.py`, `nifi/build_template.py` and `website/app.js`).

## Spark job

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
- Two checkpoint locations (`checkpoints/pages`, `checkpoints/totals`) make a
  restart resume from the committed Kafka offsets.
- `startingOffsets=earliest` makes tests replayable; `latest` is for live demos.

## Failure modes

| Failure | Effect | Handling |
|---|---|---|
| API unreachable / changed | No live records | Switch to the fallback branch (same downstream) |
| Kafka down | NiFi publish fails | `PublishKafka` failure relationship + back-pressure queue; restart Spark when Kafka is back |
| Spark query stopped | Offsets stay in the checkpoint | Restart with the same `checkpointLocation`; duplicates are at-most-one micro-batch |
| Late records | Window already printed | Watermark (10 min) tolerates lateness; later records are dropped by Spark |
| Malformed JSON | Parse yields nulls | Rows with null title/sizes/timestamp are filtered before aggregation |
