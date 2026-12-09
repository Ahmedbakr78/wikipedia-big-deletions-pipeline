<!-- احمد ابوبكر حنفى عبدالخالق -->
# Glossary

Every term used in this project, in one place. Terms are grouped; within a
group they are alphabetical.

## The domain

| Term | Meaning here |
|---|---|
| **Recent change** | One event from the MediaWiki recent-changes API: a page title, sizes before and after, a timestamp, a revision id and an editor handle. |
| **Delta** | `newlen - oldlen`. Negative means text was removed; the rules only ever fire on a negative delta. |
| **Big deletion** | An edit removing at least the threshold (default 5 000 bytes) in one go -- the assignment rule. |
| **Page blanked** | An edit that leaves the page at zero bytes. The strongest vandalism signal, even on a small page. |
| **Mass removal** | At least 80 % of a page removed **and** at least 2 000 bytes -- targeted vandalism below the absolute threshold. |
| **Alert** | A record that matched at least one rule. Exactly one reason is attached, by priority. |
| **Reason** | `big-deletion`, `page-blanked` or `mass-removal`. Determined once, in priority order. |
| **Vandalism triage** | Ranking suspicious edits so a human can review the most damaging first. This project never decides guilt. |

## The pipeline

| Term | Meaning here |
|---|---|
| **Pipeline** | The whole chain: source -> NiFi -> Kafka -> Spark -> console. |
| **Stage** | One tool with one job: ingest/filter, transport, process, present. |
| **FlowFile** | NiFi's unit of data: content plus attributes. One flowfile per recent change after `SplitJson`. |
| **Processor** | A NiFi node performing one operation (fetch, split, route, publish...). |
| **Connection** | A NiFi queue between two processors. It can back-pressure. |
| **Relationship** | A processor's named outcome (`success`, `failure`, `matched`, `unmatched`...). Each must be connected or terminated. |
| **Expression Language (EL)** | NiFi's `${...}` mini-language, e.g. `${newlen:minus(${oldlen})}`. It cannot see attributes created by the same processor. |
| **Controller service** | A shared NiFi service (e.g. a schema registry). This project needs none. |
| **Template** | An exported NiFi flow (XML) that can be uploaded and dragged onto the canvas. |
| **Provenance** | NiFi's per-flowfile history -- where data came from and went. |
| **Back-pressure** | When a queue reaches its threshold, NiFi stops scheduling upstream instead of dropping data. |
| **Dead letter** | A path for records that failed processing. Here: a `LogAttribute - errors` processor fed by every failure relationship. |

## Kafka

| Term | Meaning here |
|---|---|
| **Broker** | One Kafka server. This project runs one, locally. |
| **KRaft** | Kafka's built-in metadata mode (no ZooKeeper). |
| **Topic** | A durable, replayable log. Here: `wiki-deletions`. |
| **Partition** | An ordered slice of a topic. Three here. |
| **Offset** | A message's position in a partition. Checkpoints commit offsets. |
| **Producer** | Writes messages. Here: NiFi's `PublishKafka_2_6`. |
| **Consumer** | Reads messages. Here: Spark's Kafka source. |
| **Consumer group** | Consumers sharing partitions. Spark uses one group. |
| **Message** | One JSON object in this project: one alert. |
| **Replication factor** | Copies of each partition. 1 with a single broker. |
| **acks** | Producer acknowledgement setting. `all` waits for the full in-sync replica set. |

## Spark Structured Streaming

| Term | Meaning here |
|---|---|
| **Structured Streaming** | Spark's DataFrame-based stream engine: a stream is an unbounded table. |
| **Micro-batch** | One small execution of the streaming query. |
| **Source / sink** | Where data comes from / goes. Here: Kafka source, console sink. |
| **Schema / `StructType`** | The declared shape of incoming JSON. Explicit here, never inferred. |
| **`from_json`** | Parses a JSON string column into a struct using the schema. |
| **Event time** | The timestamp inside the record (Wikipedia's edit time). |
| **Processing time** | When Spark received the record. Windows here use event time. |
| **Watermark** | The bound on how late data may arrive (10 minutes). State older than the watermark is discarded and its window printed. |
| **Tumbling window** | Fixed, non-overlapping windows. Here: 5 minutes. |
| **Append mode** | Emit a window only once, when it is final. |
| **Update mode** | Emit a window every time it changes (not used: partial results). |
| **Complete mode** | Re-emit the whole result table every batch (not used: unbounded). |
| **State / state store** | The per-window accumulators Spark keeps between micro-batches. |
| **Checkpoint** | Directory holding committed offsets + state + query metadata. Three here: `pages`, `totals` and `editors`. |
| **Trigger** | How often a micro-batch runs (`--trigger`, default 10 s). |
| **Starting offsets** | `earliest` replays the topic; `latest` reads only new messages. |
| **Late data** | A record whose event time is behind the watermark. Dropped, by design. |
| **Top-N** | The N most affected pages per window (`--top-n`, default 10). |
| **`approx_count_distinct`** | An approximate distinct count -- enough for "how many editors", much cheaper than exact. |
| **`foreachBatch`** | Working with each micro-batch's output as a normal DataFrame (used for pretty printing). |
| **At-least-once / exactly-once** | Delivery guarantees. Printing here is at-least-once; the aggregate state is exactly-once per checkpoint. |
| **`local[*]`** | Spark in one JVM using every local core. |

## Privacy and security

| Term | Meaning here |
|---|---|
| **PII / personal data** | Data relating to a person. An editor handle is one; a page title is not. |
| **Aggregate** | A summary (count, share, top page) that does not identify a person. |
| **Hashing / SHA-2** | One-way transformation. Used to count distinct editors without keeping handles. |
| **Anonymisation** | Removing identifying fields. The fallback uses stable pseudonyms. |
| **Pseudonym** | A replacement handle (`editor-1a2b3c`) that is not reversible. |
| **Salt** | Extra randomness mixed into a hash. The salt is not stored. |
| **User-Agent** | The descriptive string the pipeline sends to the API. |
| **Rate limit** | A cap on API use. Polling once a minute is far below it. |

## Build, test and docs

| Term | Meaning here |
|---|---|
| **Offline suite** | The tests that need no Java, Spark, NiFi or Kafka: `python3 -m pytest tests -q`. |
| **Parity test** | Executes the website rules with Node and compares them with the Python rules. |
| **Fixture** | Saved data used by tests (`fallback_recentchanges.json`, `sample_known_records.json`). |
| **Fallback** | The saved API response used when the live call is unavailable. It replaces only the live call. |
| **Replay** | Running the Spark aggregations in batch mode on the fallback (`--replay`). |
| **Idempotent** | Running it twice has the same effect as once (`create-topics.sh`). |
| **Declarative spec** | The Python lists describing the NiFi flow; the XML is generated from them. |
| **CI** | GitHub Actions running the offline suite, the template freshness check and a compile check. |
