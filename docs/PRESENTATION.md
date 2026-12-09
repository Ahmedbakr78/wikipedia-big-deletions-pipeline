<!-- احمد ابوبكر حنفى عبدالخالق -->
# Presentation outline

~12 minutes + questions. One slide per row; notes are what to say, not what to
put on the slide.

| # | Slide | Say / show |
|---|---|---|
| 1 | Title | Wikipedia Big Deletions Alert -- real-time pipeline with NiFi, Kafka and Spark. Team + Team ID. |
| 2 | Problem | Vandalism deletes large chunks of text. We want an alert stream of big deletions, per page and per editor, in real time. |
| 3 | Data source | MediaWiki recent-changes API: free, public, no key. Show one record: title, oldlen, newlen, timestamp, user. |
| 4 | Architecture | Show `docs/diagrams/architecture.svg`: source -> NiFi -> Kafka -> Spark -> console. One sentence per box. |
| 5 | NiFi ingestion | InvokeHTTP polls every 60 s; SplitJson makes one flowfile per change; EvaluateJsonPath extracts fields. Fallback branch: GetFile reads the saved response -- only the live call is replaced. |
| 6 | Filtering | `delta = newlen - oldlen`; rules: `<= -5000` (assignment), blanked page, mass removal (own rules). Why: medium pages vandalised below the absolute threshold. Show kept vs dropped counts. |
| 7 | Publish | RouteOnAttribute -> AttributesToJSON -> PublishKafka_2_6 -> topic `wiki-deletions`. One JSON record per message. Show the console consumer. |
| 8 | Spark processing | Explicit schema, defensive re-check, watermark 10 min, 5-minute windows, top-N pages, append mode. |
| 9 | Console output | Screenshot of the ranking + window summary. Explain why append prints after the watermark. |
| 10 | Testing | Six checklist tests, the full automated offline suite. Show one screenshot per manual test. |
| 11 | Problems solved | e.g. NiFi attributes are strings -> explicit schema; overlapping rules -> helper attributes + single route; duplicate printing on restart -> checkpoint + at-least-once explanation; fallback keeps the demo alive without internet. |
| 12 | Privacy | Aggregates only, hashed editor keys, public fields only, descriptive User-Agent, no telemetry. |
| 13 | Demo | Run the pipeline live (or replay the fallback) and show the console updating. |
| 14 | Questions | Each member can explain every stage -- prepare the "questions" list below. |

## Questions to be ready for

1. Why filter in NiFi instead of Spark? (Kafka should carry only the records we need; Spark still re-checks defensively.)
2. What is a watermark and why 10 minutes? (Tolerates late records; a window prints once after the watermark passes.)
3. Why `append` and not `update`? (The window aggregate is final only after the watermark; `update` would print partial results.)
4. What happens on restart? (Checkpoints store offsets + state; resumes; possible duplicates from at-least-once printing -- explained.)
5. Why hash the editor? (We only need distinct counts; the handle is personally identifiable data.)
6. Why three rules? (Assignment rule + blanking + mass removal; each with a concrete example.)
7. Why `startingOffsets=earliest`? (Repeatable tests; `latest` for a live demo.)
8. Why is `delta` recomputed in Spark? (Producer bugs / manual messages; one line of defensive code.)
9. Why the fallback branch? (Demo without internet or if the API changes; identical downstream.)
10. What is back-pressure? (Queue threshold stops upstream scheduling; demonstrated in the test.)
