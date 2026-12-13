<!-- احمد ابوبكر حنفى عبدالخالق -->
# Changelog

All notable changes to this project are documented here.
Format based on [Keep a Changelog](https://keepachangelog.com/); the project
follows [Semantic Versioning](https://semver.org/).

## [1.14.0] - 2026-12-13

### Fixed
- **Deep-check fixes (2026-12-13):** `./run.sh nifi` now re-detects the NiFi
  URL while NiFi starts (a local HTTP NiFi on 8081 was missed while polling the
  HTTPS default), `nifi-status` works without a password on anonymous
  instances, the NiFi start is detached from the output pipe, and the
  dashboard's Kafka bridge URL is configurable in Account instead of being
  hard-coded to port 8765. Fresh evidence is in `docs/TEST_EVIDENCE.md`.
- **NiFi rule bug:** `blanked` referenced `delta` inside the same
  `UpdateAttribute` that creates it, so EL never saw a delta and the
  page-blanked rule could not fire. It now compares `newlen` with `oldlen`.
- **NiFi error handling:** every failure, retry and malformed-record
  relationship is routed to the error log instead of being auto-terminated,
  and the EL expressions are generated from the rule constants.
- **Stale duplicate flow removed:** an older copy of the flow running flat on
  the NiFi root canvas was still publishing raw editor handles; it was
  stopped, purged and deleted. The single remaining flow publishes only the
  SHA-256 `user_key`.

### Added
- **Website v1.14.0 -- more control, more rules, better mobile:**
  - **Instant theme switching** by default (an optional fade is one switch),
    plus **sidebar on either side**, **optional bottom navigation**, **toast
    messages off**, and a **screen wake lock** during a run.
  - **Rule profiles**: save/load/delete named snapshots of the threshold and
    every custom rule, and export the current set as JSON.
  - **Rule tools**: duplicate a rule, reorder custom rules (priority matters),
    per-rule hit stats with a shadowed-rule warning, and a test bench filled
    from the last or a random real record.
  - **Two more accents** (emerald, indigo) and two presets (Forest, Rose).
  - **Service-worker update check** in Account with a reload action.
  - **Mobile polish**: edge-swipe opens the drawer, dialogs are bottom sheets,
    and every view was measured at 320 px with zero horizontal overflow.
  - **Contrast fixes**: theme buttons no longer inherit the opposite palette
    (a real bug), primary buttons and green text now pass WCAG AA in both
    themes. Lighthouse over HTTP: accessibility 100, best practices 100, SEO 100.
  - **Features view**: a "What's new" section with badges, 82 catalogue
    entries (28 marked new in this release).
  - Three stale "50 000 records" placeholders and a "per user" line were
    corrected to the real 100 000-record sample and the window aggregate.
- **Third live walk merged**: the fallback is now **159 998 real records**
  (50.6 MB, 429 alerts across 213 windows, 29 h 33 min of edits). The walk
  starts at the oldest saved record, so it adds new history instead of
  re-fetching what the repo already has, and it backs off politely on the
  shared-IP rate limit. The dashboard keeps a 100 000-record subset.
- **Maximum real dataset**: the dashboard replays **100 000 real records**
  (169 alerts) from the saved fallback, itself a 100-page live API walk;
  `scripts/fetch_website_demo.py` keeps the provenance metadata
  (source, counts, anonymisation, SHA-256) shown in the Data explorer.
  `scripts/fetch_fallback.sh` pages the API with retries and salted pseudonyms,
  and `scripts/build_expected_counts.py` validates the data and regenerates the
  expected counts from the shared rules.
- **Scale performance**: bulk runs materialize only the visible console tail
  (over 10 M records/s on the full sample), threshold counts are cached, and the
  Data explorer has page jump.
- **PWA polish**: 192/512 and maskable PNG icons, an apple-touch icon and a
  network-first service worker that still works offline.
- **Website v1.11.0**: a **Data explorer** view (search, verdict filter,
  sorting, paging, record details), **record import** in Account (MediaWiki JSON
  or an array; handles are replaced in memory), **distinct-editor aggregates**
  per window and per run, **compound and max-newlen custom rules**, a **layout
  width** control, **swipe-to-close** for the mobile drawer, tooltips in the
  collapsed icon rail, labelled stacked table cells on phones, **pin reset**,
  and a single version number everywhere.
- **Faster replay in the dashboard**: console writes are batched, renders are
  scheduled once per frame, the overview stats are cached instead of recomputed
  per record, and session saves are throttled.
- **Spark tuning options**: `--max-offsets-per-trigger` (bounded micro-batches),
  `--shuffle-partitions`, adaptive execution (AQE), a 10-second default trigger
  and a cached frame in the offline replay.
- `docs/FEATURES.md`: the complete feature inventory, grouped and searchable.
- **Five more hand-checked rule cases** (20 total): exact mass-removal
  boundaries, priority ties and no-removal edits.
- **Documentation overhaul**: the README is now the full project story --
  at-a-glance facts, design principles, a one-record walkthrough, rule
  boundary table, stage-by-stage details, CLI reference, FAQ, roadmap and
  release history -- and `docs/ARCHITECTURE.md` gained system context,
  responsibility boundaries, restart semantics, data contracts and a
  design-decision log.
- **Four new SVG diagrams** (`docs/diagrams/`): the rules decision tree, the
  end-to-end sequence, the Spark job internals and the local deployment
  topology -- plus `docs/DIAGRAMS.md`, an index of every diagram.
- **New documents**: `docs/DATA_DICTIONARY.md` (every field and saved file
  shape), `docs/GLOSSARY.md` (all project terms), `docs/FAQ.md`,
  `docs/PERFORMANCE.md` (cost shape, tuning and scaling) and
  `docs/ROADMAP.md`.
- `run.sh stop`: stop Spark, NiFi and Kafka in one go.
- `run.sh`: one command for every stage (test, replay, kafka, topic, nifi,
  stream, consume, website, all, full, status, clean) with local tool
  auto-detection.
- NiFi deployment through the REST API (`nifi/deploy_flow.py`) with a real
  exported flow definition (`nifi/wiki-deletions-flow.json`).
- NiFi canvas screenshot (`docs/screenshots/nifi-canvas.jpeg`).
- Website: rules playground, threshold sensitivity chart, configurable alert
  threshold, collapsible sidebar, rounded sidebar and topbar.
- Docs: real-run evidence in `docs/evidence/` (NiFi -> Kafka messages, Spark
  console reading NiFi's topic, back-pressure, NiFi restart).

### Changed
- License switched from MIT to **AGPL-3.0**.
- **NiFi flow hardened**: every failure relationship now ends in a
  `LogAttribute - errors` dead-letter path (source outage, unparsable record,
  Kafka publish failure) instead of being auto-terminated;
  `PublishKafka_2_6` uses `acks=all`.
- **Bigger, more real dataset**: the fallback is now 1 522 records curated from a
  6 000-record live API sample (329 KB, 22 alerts across 14 windows, 1 500
  normal edits kept). The website demo uses a 400-record subset. Salted
  pseudonyms replace handles (the salt is not stored).
- NiFi flow: two `UpdateAttribute` stages (EL cannot see attributes created in
  the same processor), corrected processor classes and Kafka property names,
  `unmatched` relationship terminated.
- Spark: `multiLine` JSON reading for the pretty-printed fallback; window
  labels converted back to UTC.

### Ideas
- A dead-letter Kafka topic for malformed records.
- Optional Grafana/JSON console sink next to the readable output.
- Multi-broker Kafka profile for a more realistic demo.

## [1.0.0] -- 2026-12-09

### Added
- **NiFi stage**: declarative flow generator (`nifi/build_template.py`) and the
  generated 10-processor template `nifi/wiki-deletions-flow.xml`:
  InvokeHTTP live source, GetFile fallback, SplitJson, EvaluateJsonPath,
  UpdateAttribute (`delta`), RouteOnAttribute (3 rules), AttributesToJSON,
  PublishKafka_2_6 and LogAttribute for both outcomes.
- **Kafka stage**: idempotent topic creation, pretty console consumer, sample
  producer and 12 sample alert messages for `wiki-deletions`.
- **Spark stage**: Structured Streaming job with an explicit schema, defensive
  rule re-check, watermark + 5-minute windowed aggregations (per page and per
  window), top-N console rendering, two checkpoint locations, CLI options and
  an offline `--replay` mode.
- **Shared rules library** (`spark/wiki_deletions_lib.py`) with no PySpark
  dependency, used by the job, the tests and the docs.
- **Data**: anonymised real fallback response (60 records, 12 alerts), a
  14-case known sample and the expected aggregation counts.
- **Tests**: 91 offline tests covering rules, fallback counts, the NiFi
  template, Spark script contracts and the website (including JS/Python rule
  parity via Node).
- **Docs**: architecture with diagrams, setup guide, per-stage READMEs, test
  evidence, presentation outline, ethics and cover sheet.
- **Website**: the Wiki Deletions Control Room -- light/dark/system themes,
  five accents, mobile drawer, hidden scrollbars, silent reload, live
  pipeline simulator, alerts explorer, account settings, command palette.
- CI workflow running the offline suite.
