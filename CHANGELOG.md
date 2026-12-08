# Changelog

All notable changes to this project are documented here.
Format based on [Keep a Changelog](https://keepachangelog.com/); the project
follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Website: rules playground, configurable alert threshold (1 000-20 000 B),
  collapsible desktop sidebar.
- Spark: real end-to-end run on JDK 21 + Spark 3.5.1; fixed `multiLine` JSON
  reading for the pretty-printed fallback and UTC window labels.
- Docs: real-run evidence in `docs/evidence/`.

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
