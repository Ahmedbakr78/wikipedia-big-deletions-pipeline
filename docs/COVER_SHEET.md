<!-- احمد ابوبكر حنفى عبدالخالق -->
# Selected Topics -- cover sheet

One sheet per team, for the submission.

| Field | Value |
|---|---|
| Course | Selected Topics |
| Project | Real-Time Data Pipeline Projects |
| Selected topic | **7 -- Wikipedia Big Deletions Alert** |
| Team ID | _fill in from the course sheet_ |
| Team name | _fill in_ |
| Submission date | 2026-12-09 |

## Team members

| # | Name | ID | Main responsibility |
|---|---|---|---|
| 1 | Ahmed Abobakr | _fill in_ | NiFi flow, Kafka, Spark job, tests, docs |
| 2 | _fill in_ | | |
| 3 | _fill in_ | | |

## Selected project card

> **7 -- Wikipedia Big Deletions Alert**
> Detect edits that remove a large amount of text, which are candidates for
> vandalism review. Source: recent changes API (`sizes` -> `oldlen`, `newlen`).
> NiFi computes `delta = newlen - oldlen`, routes alerts below -5000 bytes and
> the rest to normal, and we add our own rules (blanked page, >= 80 % removed).
> Kafka topic: `wiki-deletions`. Spark counts big deletions per page and per
> editor in each window and prints the most affected pages.

## Deliverables checklist

- [x] NiFi flow definition and template (`nifi/wiki-deletions-flow.json`,
      `nifi/wiki-deletions-flow.xml`)
- [x] NiFi canvas screenshot (`docs/screenshots/nifi-canvas.jpeg`) -- no
      controller services are needed, as documented in `nifi/README.md`
- [x] Kafka topic names + creation commands (`kafka/create-topics.sh`,
      `kafka/README.md`)
- [x] Spark script + `spark-submit` with `--packages` (`spark/`,
      `spark/run_stream.sh`)
- [x] Console output evidence (text captures in `docs/evidence/`, plus the
      dashboard console in `docs/screenshots/website-live-pipeline.jpeg`)
- [x] Test evidence (`docs/TEST_EVIDENCE.md`)
- [x] Presentation (`docs/PRESENTATION.md`)
- [x] This cover sheet

Every requirement is tracked one by one in
[`ASSIGNMENT_CHECKLIST.md`](ASSIGNMENT_CHECKLIST.md).
