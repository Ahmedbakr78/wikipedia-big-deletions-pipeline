# Selected Topics -- cover sheet

Fill this in for the submission (one sheet per team).

| Field | Value |
|---|---|
| Course | Selected Topics |
| Project | Real-Time Data Pipeline Projects |
| Selected topic | **7 -- Wikipedia Big Deletions Alert** |
| Team ID | _TBD_ |
| Team name | _TBD_ |
| Submission date | _TBD_ |

## Team members

| # | Name | ID | Main responsibility |
|---|---|---|---|
| 1 | Ahmed Abobakr | _TBD_ | NiFi flow, Kafka, Spark job, tests, docs |
| 2 | _TBD_ | | |
| 3 | _TBD_ | | |

## Selected project card

> **7 -- Wikipedia Big Deletions Alert**
> Detect edits that remove a large amount of text, which are candidates for
> vandalism review. Source: recent changes API (`sizes` -> `oldlen`, `newlen`).
> NiFi computes `delta = newlen - oldlen`, routes alerts below -5000 bytes and
> the rest to normal, and we add our own rules (blanked page, >= 80 % removed).
> Kafka topic: `wiki-deletions`. Spark counts big deletions per page and per
> editor in each window and prints the most affected pages.

## Deliverables checklist

- [x] NiFi flow definition (`nifi/wiki-deletions-flow.xml`)
- [ ] NiFi canvas screenshots (running, controller services -- none needed)
- [x] Kafka topic names + creation commands (`kafka/`)
- [x] Spark script + `spark-submit` with `--packages` (`spark/`)
- [ ] Console output recording/screenshots
- [x] Test evidence (`docs/TEST_EVIDENCE.md`)
- [x] Presentation (`docs/PRESENTATION.md`)
- [x] This cover sheet
