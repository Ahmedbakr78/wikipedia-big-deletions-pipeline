# Features

Every feature of the Wikipedia Big Deletions Alert project, grouped by where it
lives. The control-room list matches the **Features** view inside the app
(`website/app.js`), which is searchable and always shows the current count.

- [The pipeline](#the-pipeline)
- [Alert rules](#alert-rules)
- [The control room](#the-control-room)
- [Privacy](#privacy)
- [Developer and repository features](#developer-and-repository-features)
- [What is new in v1.14.0](#what-is-new-in-v1140)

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
- Sidebar: full labels on desktop, collapsible to an icon rail, on either side
  of the desktop shell, drawer on mobile (edge swipe opens it, swipe left
  closes it).
- Bottom quick navigation on phones (can be hidden).
- Command palette (`Ctrl K` or `/`).
- Keyboard shortcuts for everything common.
- Breadcrumb, UTC clock (12/24 h), theme toggle, avatar.
- Toast confirmations that never block (can be turned off).
- Skip link, focus-visible rings, `aria-current`, labelled controls.

### Appearance

- Light, dark and system themes -- every colour is a token.
- Six quick presets: Midnight, Ocean, Paper, Sunset, Forest, Rose.
- Seven accents plus any custom colour.
- Instant theme switching by default (an optional fade), so a theme change
  never flashes or animates the whole page.
- Comfortable or compact density.
- Contained or wide layout.
- Normal or high contrast.
- Expanded sidebar or icon rail; sidebar on the left or right.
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
  alerts), reason bars, a run-insights panel (biggest deletion, busiest
  window, top page, average size, editors, pages, sample span), a decision map
  (every saved record by old vs new size with the threshold drawn) and an
  affected-pages treemap (area = bytes removed, click to search a page).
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
- Custom rules with five condition types; enable, disable, duplicate, reorder or
  delete each.
- Per-rule hit stats: how often a rule matches and how often it wins first,
  with a warning when an earlier rule shadows it.
- Rule profiles: save the threshold and every custom rule as a named profile,
  load or delete it in a click, and export the current set as JSON.
- Rule test bench: every rule checked in priority order for any size pair --
  fill it from the last record or a random saved record.
- Rules playground with instant verdict and threshold-sensitivity chart.
- Rule priority list.

### Account

- Profile (display name and role for the avatar initials only).
- Every appearance, notification and data setting, searchable.
- Default view, auto-start, default speed, window size, alert threshold,
  console limits, clock format, session restore, confirmations.
- Theme transition, sidebar side, bottom navigation, toast messages and a
  screen wake lock during a run.
- Data source: bundled sample, live Wikipedia, the local Kafka bridge (with a
  configurable bridge URL) or an imported file.
- Backup: export/import settings, export alerts, full backup, Markdown
  session report.
- Diagnostics: version, storage used, records, alerts, theme, speed, one copy
  button; plus a service-worker update check.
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
- Eleven SVG diagrams plus Mermaid diagrams in the docs.
- Full documentation set: architecture, setup, data dictionary, test evidence,
  presentation, demo script, FAQ, glossary, performance, roadmap, ethics and
  this feature list.
- Saved real-run evidence and screenshots in `docs/`.

## What is new in v1.14.0

| Feature | Where |
|---|---|
| Instant theme switching (optional fade) | Account → Appearance |
| Sidebar on the left or right | Account → Appearance |
| Seven accents (emerald and indigo added) and two new presets (Forest, Rose) | Account → Appearance |
| Bottom navigation can be hidden | Account → Appearance |
| Toast messages can be turned off | Account → Notifications |
| Screen wake lock during a run | Account → Data & behaviour |
| Service-worker update check and reload | Account → App updates |
| Rule profiles (save / load / delete) and rule export | Rules builder |
| Per-rule hit stats with a shadowed-rule warning | Rules builder |
| Duplicate and reorder custom rules | Rules builder |
| Test bench filled from the last or a random real record | Rules builder |
| Edge-swipe opens the mobile drawer; dialogs are bottom sheets on phones | Mobile |
| Zero horizontal overflow at 320 px in all eight views | Mobile |
| "What's new" section with new badges in the feature catalogue | Features |
| Contrast fixes: theme buttons no longer inherit the wrong palette, primary buttons and green text pass WCAG AA | Light and dark |
| Lighthouse: accessibility 100, best practices 100, SEO 100 (served over HTTP) | Website |

Previous release notes are in [`CHANGELOG.md`](../CHANGELOG.md).
