<!-- احمد ابوبكر حنفى عبدالخالق -->
# Roadmap

Where the project is, what comes next and what it deliberately will not do.

## Shipped

- [x] **v1.0.0** -- first complete release: NiFi flow generator and template,
      Kafka scripts, Spark streaming job with windowed aggregation, fallback
      data, offline tests, full docs, control-room dashboard.
- [x] **v1.1.0** -- the full pipeline executed for real: NiFi deployed through
      the REST API, Kafka messages checked end to end, Spark streaming from
      NiFi's topic, real-run evidence captured.
- [x] **v1.2.0** -- one-command runner (`run.sh`), AGPL-3.0, polished
      dashboard chrome, NiFi canvas screenshot.
- [x] **v1.3.0** -- bigger, more real data: 1 522 records curated from a
      6 000-record live sample.
- [x] Dead-letter path: every NiFi failure relationship goes to an error
      `LogAttribute`; `PublishKafka_2_6` uses `acks=all`.

## Next

- [ ] **Dead-letter Kafka topic** for malformed records (instead of only a log),
      with a small consumer that summarises them.
- [ ] **One rules file** consumed by NiFi, Spark and the website, so changing a
      rule means changing one file (the parity tests stay as the safety net).
- [ ] **JSON / Grafana console sink** next to the readable output, so a
      dashboard can consume the aggregates directly.
- [ ] **Multi-broker Kafka profile** (3 brokers, replication 2) in `run.sh`.
- [ ] **Cluster-mode Spark profile** with the same code.

## Ideas

- [ ] A replayable historical day of recent changes, for repeatable demos.
- [ ] Page watchlists: only rank pages someone cares about.
- [ ] A small TUI showing the ranking live.
- [ ] GitHub Actions job publishing the dashboard to Pages on every release.
- [ ] Screenshot tests for the dashboard (Playwright) in CI.

## Non-goals

- **Identifying or accusing vandals.** The project reports aggregates for
  human review; it never names people. See [`ETHICS.md`](ETHICS.md).
- **Automated reverts.** Acting on Wikipedia would need an account, bot
  policy and a human in the loop -- out of scope for a pipeline project.
- **A database.** Nothing here needs one; Kafka and checkpointed state cover
  the durability requirements.
- **Storing raw editor handles.** Hashed counts only, ever.

## Versioning

The pipeline follows [SemVer](https://semver.org/) via the git tags and
GitHub releases; the dashboard has its own app version shown in Account. Both
are listed in [`CHANGELOG.md`](../CHANGELOG.md).
