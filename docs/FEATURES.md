# Features

Every feature of the Wikipedia Big Deletions Alert project, grouped by where it
lives. The control-room list matches the **Features** view inside the app
(`website/app.js`), which is searchable and always shows the current count.

- [The pipeline](#the-pipeline)
- [Alert rules](#alert-rules)
- [The control room](#the-control-room)
- [Privacy](#privacy)
- [Developer and repository features](#developer-and-repository-features)
- [What is new in v1.11.0](#what-is-new-in-v1110)

## The pipeline

| Feature | What it does |
|---|---|
| Live public source | The MediaWiki recent-changes API -- free, no account, no API key. |
| Filter before Kafka | NiFi routes only alert-worthy records, so the topic stays clean. |
| One JSON record per message | `SplitJson` + `AttributesToJSON` produce exactly one object per Kafka message. |
| Explicit schema | Spark parses every message with `from_json` and a declared `StructType`. |
| Defensive re-check | Spark re-applies the rules, so a producer bug cannot flood the console. |
| Three windowed aggregations | Per page, per window and per editor, 5-minute tumbling windows, 10-minute watermark. |
| Restart-safe | Checkpoint locations let each query resume from stored Kafka offsets. |
| Bounded micro-batches | `maxOffsetsPerTrigger` keeps latency flat when a backlog builds up. |
| Adaptive execution | AQE coalesces the small shuffle partitions of each micro-batch. |
| Fallback replay | The saved API response runs the same aggregations offline, without Kafka. |
| Top-N ranking | The most affected pages per window, ranked by bytes removed. |
| Readable console | Fixed-width tables with window labels in UTC, page ranking and totals. |

## Alert rules

| Rule | Condition | Why |
|---|---|---|
| `big-deletion` | `delta <= -threshold` (default 5 000 B) | The assignment rule. Threshold configurable everywhere. |
| `page-blanked` | `newlen = 0` | A fully emptied page is a strong vandalism signal even when it was small. |
| `mass-removal` | `>= 80 % removed` and `>= 2 000 B` | Catches targeted vandalism on medium pages below the absolute threshold. |
| Custom rules | Your own, evaluated after the built-ins | Extend the filter without touching code. |

Custom rule conditions in the app:

- removed at least **N bytes**,
- removed at least **N %**,
- removed at least **N %** *and* **M bytes** (compound),
- page left at most **N bytes**,
- page is blanked.

Priority is deterministic everywhere: `big-deletion` → `page-blanked` →
`mass-removal` → custom rules in the order you added them.

## The control room

`website/index.html` -- vanilla HTML/CSS/JS, no frameworks, no build step, no
network requests.

### Navigation and chrome

- Eight views: Overview, Live pipeline, Alerts, Data explorer, Rules builder,
  Features, Account, Docs.
- Sidebar: full labels on desktop, collapsible to an icon rail, drawer on mobile.
- Bottom quick navigation on phones.
- Command palette (`Ctrl K` or `/`).
- Keyboard shortcuts for everything common.
- Breadcrumb, UTC clock (12/24 h), theme toggle, avatar.
- Toast confirmations that never block.
- Skip link, focus-visible rings, `aria-current`, labelled controls.

### Appearance

- Light, dark and system themes -- every colour is a token.
- Four quick presets: Midnight, Ocean, Paper, Sunset.
- Five accents plus any custom colour.
- Comfortable or compact density.
- Contained or wide layout.
- Normal or high contrast.
- Expanded sidebar or icon rail.
- Rounded, soft or sharp corners.
- Interface or monospace font; 85-120 % text size.
- Animations on/off; silent reload; transparency on/off.

### Live pipeline

- Start, pause, step and reset, at six speeds (Instant, Max, Turbo, Fast,
  Normal, Slow).
- Progress bar and `processed / total` counter.
- Stats: seen, kept, dropped, keep rate, bytes removed, distinct editors.
- Console with All / Kept / Dropped filter, search, clear and configurable
  history.
- Kept-vs-dropped donut and reason chips.
- A live flow map with per-stage counters (records in, kept/dropped, windows,
  pages hit, keep rate).
- Event-time window timeline, window heatmap (click a cell to drill into its
  alerts), reason bars and a run-insights panel (biggest deletion, busiest
  window, top page, average size, editors, pages, sample span).
- Windows bar chart and summary table (alerts, removed, pages, editors, top
  page), with drill-down into Alerts.
- Top affected pages leaderboard across all windows.
- Instant runs print the measured throughput.

### Alerts

- Search by page, reason or rule name.
- Minimum-bytes filter and reason filter.
- Sort by newest, removed bytes or page, ascending or descending.
- Page size 10 / 25 / 50 / all.
- Window drill-down with a one-click clear.
- Pin alerts (persisted) and filter to pinned only.
- Details dialog with every field and copy-as-JSON (never an editor handle).
- Export JSON or CSV; clear.

### Data explorer

- Browse every saved record, including the ones the filter drops.
- Search by page title; filter All / Kept / Dropped.
- Sort by timestamp, removed bytes or page; 25 / 50 / 100 rows per page.
- Row details: sizes, delta, verdict, reason and window.
- Import your own MediaWiki recent-changes JSON, or go back to the bundled
  sample at any time.

### Rules builder

- Threshold presets (Sensitive 2 000 B, Balanced 5 000 B, Strict 10 000 B),
  each showing how many records it keeps.
- Custom rules with five condition types; enable, disable or delete each.
- Rule test bench: every rule checked in priority order for any size pair.
- Rules playground with instant verdict and threshold-sensitivity chart.
- Rule priority list.

### Account

- Profile (display name and role for the avatar initials only).
- Every appearance, notification and data setting, searchable.
- Default view, auto-start, default speed, window size, alert threshold,
  console limits, clock format, session restore, confirmations.
- Data source: bundled sample or an imported file.
- Backup: export/import settings, export alerts, full backup, Markdown
  session report.
- Diagnostics: version, storage used, records, alerts, theme, speed, one copy
  button.
- Install as an app (PWA), and the danger zone (clear data, reset settings,
  reset pins).

### Features and Docs

- Searchable feature inventory with the live total.
- Keyboard-shortcut table.
- Copy-ready quick starts for Kafka, NiFi, Spark and the offline replay, plus
  links to the repository documents.

## Privacy

- Aggregates only: counts, shares and top pages -- never handles, names or IPs.
- Editor handles are used for counting (hashed in Spark, keyed in the browser)
  and never printed or stored in the output.
- Public fields only: title, sizes and timestamp.
- A descriptive User-Agent and a polite polling rate for the source.
- No cookies, accounts, telemetry or external assets; preferences live in
  `localStorage` only.

## Developer and repository features

- The full offline test suite: rules, aggregation, NiFi template, Spark contracts and
  website promises -- no Java, Spark, NiFi or Kafka needed.
- The website rules are executed with Node and compared against the Python
  rules on every saved record.
- One-command workflows: `make test`, `make verify`, `make website`,
  `./run.sh ...`.
- CI workflow running the suite and the NiFi template check.
- Seven SVG diagrams plus Mermaid diagrams in the docs.
- Full documentation set: architecture, setup, data dictionary, test evidence,
  presentation, demo script, FAQ, glossary, performance, roadmap, ethics and
  this feature list.
- Saved real-run evidence and screenshots in `docs/`.

## What is new in v1.11.0

| Feature | Where |
|---|---|
| Data explorer with search, filters, sorting and paging | Website |
| Import your own records (MediaWiki JSON or an array) | Account → Data source |
| Distinct-editor aggregates per window and per run | Pipeline, windows table, report |
| Compound custom rule (`% and bytes`) and `max newlen` rule | Rules builder |
| Layout width control (contained / wide) | Account → Appearance |
| Swipe-away mobile drawer with focus return | Mobile |
| Tooltips in the collapsed icon rail | Sidebar |
| Stacked table cells now carry labels on phones | Alerts, windows, data |
| One version number everywhere (`1.11.0`) | App, docs, diagnostics |
| Batched rendering and cached overview stats (instant replay stays smooth) | Website |
| Live flow map, window timeline, window heatmap, reason bars and run insights | Live pipeline |
| Bounded Spark micro-batches and adaptive execution | Spark job |
