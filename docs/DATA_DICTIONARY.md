<!-- احمد ابوبكر حنفى عبدالخالق -->
# Data dictionary

Every data shape in the project: the source record, the Kafka message, the
Spark schema, the aggregates, and the saved files. Field names are exact.

## 1. Source record (MediaWiki recent changes)

One entry of `query.recentchanges[]` from
`action=query&list=recentchanges&rcprop=title|ids|sizes|timestamp|user`.

| Field | Type | Example | Used for |
|---|---|---|---|
| `type` | string | `"edit"` | Realism; not used by the rules |
| `ns` | int | `0` | Kept in the fallback for realism |
| `title` | string | `"Cloud computing"` | Grouping, top-pages ranking |
| `revid` | int | `1390364397` | Traceability in the alert JSON |
| `old_revid` | int | `1390364255` | Kept in the fallback |
| `rcid` | int | `2098887707` | Recent-change id |
| `user` | string | `"editor-3105a7"` | **Only** hashed and counted; never printed |
| `oldlen` | int | `48210` | Page size before |
| `newlen` | int | `41500` | Page size after |
| `timestamp` | ISO-8601 UTC | `"2026-12-09T02:18:32Z"` | Window assignment, watermark |

> In the saved fallback, `user` is a stable one-way pseudonym (the mapping is
> not stored). `pageid` and `comment` are deliberately absent.

## 2. Derived values

| Name | Formula | Notes |
|---|---|---|
| `delta` | `newlen - oldlen` | Negative = removed |
| `removed` | `-delta` (only when `delta < 0`) | Used in aggregates |
| `removed_percent` | `100 * -delta / oldlen` (if `oldlen > 0`) | Mass-removal test |
| `window_start` | `floor(timestamp / 5 min) * 5 min` | Tumbling window key |
| `editor_key` | `sha2(user, 256)` | Distinct counting only; dropped after |

## 3. Kafka message (`wiki-deletions`)

One JSON object per message, produced by NiFi `AttributesToJSON`.
**Every value is a string** -- NiFi attributes are strings.

```json
{
  "title": "Cloud computing",
  "user_key": "78c4732351a111a7af556153fe4faedf7a2fd7ec0134d52465270d3a37aa66d5",
  "oldlen": "48210",
  "newlen": "41500",
  "delta": "-6710",
  "revid": "1390300001",
  "eventtime": "2026-12-08T21:40:00Z",
  "reason": "big-deletion"
}
```

| Field | Type on wire | Spark cast | Final use |
|---|---|---|---|
| `title` | string | string | Group key, printed |
| `user_key` | string | string | SHA-256 one-way key, hashed again then dropped |
| `oldlen` | string | long | Validation |
| `newlen` | string | long | Validation |
| `delta` | string | long | Recomputed in Spark anyway |
| `revid` | string | string | Traceability |
| `eventtime` | string | timestamp | Window + watermark |
| `reason` | string | string | Informational; re-derived |

A sample file lives at [`kafka/sample-messages.jsonl`](../kafka/sample-messages.jsonl).

## 4. Spark explicit schema

```text
root
 |-- value: string (the Kafka message)
```

after `from_json(value, ALERT_SCHEMA)`:

```text
title: string
user_key: string
oldlen: string
newlen: string
delta: string
revid: string
eventtime: string
reason: string
```

all cast to `long` / `timestamp` as needed by `clean_alerts`. Rows with a null
title, sizes or timestamp are dropped before aggregation.

## 5. Output aggregates

### Per-page ranking (Aggregation A)

```
WINDOW 21:40-21:45 UTC
  #  PAGE                 EDITS  REMOVED  EDITORS
  1  Cloud computing        2   40.2 KB      2
```

| Column | Type | Meaning |
|---|---|---|
| `window` | struct(start, end) | 5-minute tumbling window |
| `title` | string | Page |
| `edits` | long | Kept alerts on that page in the window |
| `removed` | long | Sum of bytes removed |
| `editors` | long | Approximate distinct hashed editors |

Ranked by `removed` descending, top N (default 10) per window.

### Window summary (Aggregation B)

| Column | Type | Meaning |
|---|---|---|
| `window` | struct(start, end) | The window |
| `alerts` | long | Kept alerts in it |
| `bytes` | long | Bytes removed |
| `pages` | long | Distinct pages |
| `editors` | long | Approximate distinct editors |

## 6. Saved files

| File | Shape | Contents |
|---|---|---|
| `data/fallback_recentchanges.json` | `{batchcomplete, query.recentchanges[], _meta}` | 159 998 anonymised real records; `_meta` documents source and anonymisation |
| `data/sample_known_records.json` | `{description, threshold, cases[]}` where each case is `{name, record, expect: {keep, reason}}` | 20 hand-checked cases |
| `data/expected_counts.json` | `{total, kept, dropped, malformed, reasons, alerts[]}` | Expected aggregation of the fallback: 159 998 / 429 / 159 569; alerts are `{window_start, title, deletions, bytes_removed}` |
| `website/data/demo-records.json` | `{query.recentchanges[]}` | 100 000 merged real records used by the dashboard (same fields) |
| `website/data/demo-records.js` | `window.DEMO_RECORDS = [...]` | The same 100 000 records as a script (asserted equal by tests) |
| `kafka/sample-messages.jsonl` | one JSON object per line | 12 sample alert messages |
| `docs/evidence/*` | text / JSON / JSONL | Captured outputs of the real runs |

## 7. Settings (`localStorage`)

Stored under `wiki-deletions.settings.v1` (dashboard only):

| Group | Keys |
|---|---|
| Appearance | `theme`, `accent`, `accentCustom`, `density`, `corners`, `font`, `fontScale`, `motion`, `transparency`, `silentReload` |
| Notifications | `notifications`, `sound`, `soundVolume`, `digest` |
| Behaviour | `autoStart`, `speed`, `consoleLimit`, `threshold`, `sidebarCollapsed`, `defaultView`, `autoScroll`, `clock24`, `remember`, `confirmActions` |
| Profile | `displayName`, `role` |

The demo progress is stored under `wiki-deletions.session.v1` as
`{index, threshold}` and is replayed silently on load. Nothing leaves the
browser.
