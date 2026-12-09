<!-- احمد ابوبكر حنفى عبدالخالق -->
# Data protection and ethics

Public social data is still personal data. This project is built to use as
little of it as possible.

## What we touch

| Data | Stored? | Printed? | Why |
|---|---|---|---|
| Page title | yes | yes (top pages) | It is the subject of the alert and public content |
| `oldlen`, `newlen`, `delta` | yes | aggregates + per page | The signal itself |
| Timestamp | yes | window labels | Windowing |
| Editor handle (`user`) | **no** | **no** | Hashed in NiFi before Kafka; Spark sees only the one-way key, hashes it again and drops it |
| IP address | never requested | no | Not a public field we need |
| Edit comment | not stored in the fallback | no | Can contain personal data |
| Page id | stripped from the fallback | no | Not needed |

## Rules followed

- **Public fields only** -- title, sizes, timestamp, revision id. No scraping
  of profiles, no identifiers of people.
- **Aggregates only in the output** -- counts, shares, top words/pages.
  `spark/wiki_deletions_stream.py` prints distinct-editor *counts*, never keys.- **Descriptive User-Agent** -- `WikiDeletionsPipeline/1.0 (course project;
  privacy-first)` is sent by NiFi and by every helper script.
- **Respectful polling** -- the live source is polled once per minute (NiFi
  timer), far below any rate limit. The API is only hit by the pipeline, never
  hammered.
- **Fallback anonymisation** -- `data/fallback_recentchanges.json` was produced
  from a real API response with every handle replaced by a stable pseudonym
  (`editor-1a2b3c`). The pseudonym is not reversible.
- **Attribution** -- Wikipedia content is CC BY-SA; the project only reads its
  public API. Apache NiFi, Kafka and Spark keep their own licenses.
- **No telemetry** -- the website stores settings in `localStorage` and makes
  no network requests at all.

## What this project deliberately does not do

- It does not identify vandals or editors; it only counts distinct editors per
  window.
- It does not store raw handles anywhere: NiFi hashes the handle before publishing
  to Kafka, Spark drops the key after counting, and the fallback is pre-anonymised.
- It does not print names, handles, DIDs, IPs or any other identifier.
