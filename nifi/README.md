<!-- احمد ابوبكر حنفى عبدالخالق -->
# NiFi stage

**Apache NiFi 1.28.1** ingests the Wikipedia recent-changes feed, filters big
deletions and publishes one JSON alert per Kafka message.

## Files

| File | Purpose |
|---|---|
| `build_template.py` | Declarative spec + generator (single source of truth) |
| `wiki-deletions-flow.xml` | Generated NiFi template -- import this |

```bash
python3 build_template.py          # regenerate the XML
python3 build_template.py --check  # CI: fail if the XML is stale
```

## Deploy the flow

### Option A -- REST API (tested, recommended)

`deploy_flow.py` builds the same flow from the spec through NiFi's REST API,
inside a dedicated process group, and exports the result as a real NiFi flow
definition:

```bash
NIFI_PASSWORD='your-password' ./run.sh nifi
# or directly:
python3 nifi/deploy_flow.py --password '...' --start --export nifi/wiki-deletions-flow.json
```

`./run.sh nifi` starts NiFi if needed and auto-detects its URL (HTTP 8081 or
HTTPS 8443). A local anonymous NiFi needs no password; set `NIFI_PASSWORD`
(and optionally `NIFI_USER`, default `admin`) only when your instance requires
a login. `--reset` deletes and recreates the process group, `--mode template`
uses the XML template instead.

The exported `nifi/wiki-deletions-flow.json` is a genuine flow definition
(downloadable from a running NiFi) and can be re-imported from the UI.

### Option B -- NiFi UI template

> The REST deployment above is the verified path. The XML template is
> generated from the same spec; if your NiFi version rejects it, use Option A
> (or import the exported `wiki-deletions-flow.json`).

1. Open the NiFi UI (`https://localhost:8443/nifi` by default).
2. **Upload Template** (top bar) -> select `wiki-deletions-flow.xml`.
3. Drag the template from the palette onto the canvas.
4. Copy `data/fallback_recentchanges.json` into a `./fallback` folder next to
   the NiFi installation whenever you want to replay it (the file is consumed).
5. Start the processors (or the whole process group).

## Processors

<img src="../docs/diagrams/nifi-flow.svg" alt="NiFi processor graph" width="100%">

```
InvokeHTTP (live API)  --Response--+
                                   +--> SplitJson --> EvaluateJsonPath --> UpdateAttribute x2 --> RouteOnAttribute --alerts--> AttributesToJSON --> PublishKafka_2_6
GetFile (fallback)  ---success-----+                                                                      |
                                                                                                         +--unmatched--> LogAttribute (normal)

every failure / retry / malformed-record relationship ---------------------------------------------> LogAttribute (errors)
```

| Processor | Role | Key properties |
|---|---|---|
| `InvokeHTTP` | Live public source | `GET https://en.wikipedia.org/w/api.php?action=query&list=recentchanges...`, descriptive User-Agent, 60 s timer |
| `GetFile` | Fallback source | `./fallback`, filter `fallback_recentchanges\.json`, file is consumed after reading |
| `SplitJson` | One flowfile per record | `$.query.recentchanges[*]` |
| `EvaluateJsonPath` | Record fields as attributes | `title`, `oldlen`, `newlen`, `user`, `revid`, `eventtime` |
| `UpdateAttribute` (two stages) | Compute `delta`, helper booleans, `user_key`, `reason` | `delta = ${newlen:minus(${oldlen})}`, `user_key = ${user:hash('SHA-256')}` (Kafka never carries the handle), then `massRemoval`, `reason` |
| `RouteOnAttribute` | The filter | `alerts = ${delta:le(-5000):or(${massRemoval}):or(${blanked})}` |
| `AttributesToJSON` | One JSON record per message | attributes list, destination `flowfile-content` |
| `PublishKafka_2_6` | Publish to Kafka | `bootstrap.servers=localhost:9092`, `topic=wiki-deletions`, `use-transactions=false`, `acks=all` |
| `LogAttribute` (normal) | Dropped records | count kept vs dropped |
| `LogAttribute` (errors) | Dead-letter path | every failure, retry and malformed-record relationship |

## Filtering rules (priority order)

1. **big-deletion** -- `delta <= -5000` (the assignment rule; `delta = newlen - oldlen`).
2. **page-blanked** -- `newlen == 0` and something was removed.
3. **mass-removal** -- at least 80 % of the page removed **and** at least 2 000 bytes removed.

`blanked` compares `newlen` with `oldlen` directly: it is computed in the same
`UpdateAttribute` that creates `delta`, and NiFi EL only sees incoming
attributes, never ones created in the same processor. The second
`UpdateAttribute` then derives `massRemoval` and `reason` from the first
stage's attributes.

A record matching rule 1 is not re-checked against rules 2-3: the helper
attributes (`blanked`, `massRatio`, `massRemoval`) are evaluated per record but
the alert route is a single expression, so every kept record is routed once.

Why the extra rules? A 3 000-byte page that loses 2 500 bytes (83 %) is
obviously suspect vandalism, yet it never reaches the absolute 5 000-byte
threshold. The blanking rule catches small pages that were emptied entirely.

## Controller services

**None are required for this project.** `DetectDuplicate` (Distributed Map
Cache) and the WebSocket processors are only needed by other project cards;
this flow uses standard processors only.

## Back-pressure test

1. Stop `PublishKafka_2_6` (right-click -> Stop).
2. Configure the `RouteOnAttribute -> AttributesToJSON` connection:
   Back pressure object threshold = **10** (default is 10 000).
3. Start `InvokeHTTP` (or `GetFile` with the fallback) and watch the queue:
   it fills to 10, turns red, and NiFi stops pulling from upstream
   processors while the downstream one is stopped.
4. Screenshot the queue count and the processor status, then restart Kafka's
   processor and set the threshold back to 10 000.

## Data provenance

Every record can be traced: right-click a processor -> **View data
provenance**, or use the provenance table. Take a screenshot of:

- the source queue (InvokeHTTP or GetFile) with counts,
- the alert route counts,
- the published Kafka records.

## Screenshot checklist (for the deliverable)

- [x] Canvas with all processors running (`docs/screenshots/nifi-canvas-live.jpeg`)
- [x] `RouteOnAttribute` showing the `alerts` property (`docs/screenshots/nifi-routeonattribute-properties.jpeg`)
- [x] `PublishKafka_2_6` properties (`docs/screenshots/nifi-publishkafka-properties.jpeg`)
- [ ] Queue counts: kept vs dropped
- [ ] Source queue + Data Provenance entry
- [ ] Back-pressure queue (red)
- [ ] `PublishKafka_2_6` properties (brokers, topic)
- [ ] Data provenance for one alert record
- [ ] Back-pressure test (queue full)
