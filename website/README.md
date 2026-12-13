<!-- احمد ابوبكر حنفى عبدالخالق -->
# Website -- Wiki Deletions Control Room

A static, dependency-free dashboard for the project. Open `index.html` in a
browser -- no build step, no server, no network calls. It also installs as a
small PWA and works fully offline. By default it replays the saved real sample;
two optional live sources stream real data instead (the public Wikipedia API,
or your local Kafka topic through the bridge).

```
website/
├── index.html            markup, inline SVG icon sprite, views and dialogs
├── styles.css            design tokens, light/dark/high-contrast, responsive layout
├── app.js                theme engine, settings, live simulator, explorer, builder
├── sw.js                 offline cache (registered over http/https only)
├── manifest.webmanifest  installable "app" metadata
├── robots.txt            static-site crawler rules
├── icons/
│   ├── favicon.svg
│   ├── icon-192.png
│   ├── icon-512.png
│   └── icon-maskable-512.png
└── data/
    ├── demo-records.json  100 000 real, privacy-safe records (the full fallback)
    └── demo-records.js    the same data as a script (works from file://)
```

## Views

| View | What it does |
|---|---|
| **Overview** | Hero, pipeline diagram, filter rules, live rules playground, latest alerts, stack |
| **Live pipeline** | Replays the fallback records through the same rules as NiFi/Spark, with console search, a page leaderboard and window drill-down |
| **Alerts** | Every kept record: search, filters, sort, pins, details dialog, JSON/CSV export |
| **Data explorer** | Every saved record (kept or dropped): search, verdict filter, sort, paging and details |
| **Rules builder** | Threshold presets, custom rules, rule profiles, hit stats, rule test bench and priority order |
| **Features** | The full feature catalogue with search and keyboard shortcuts |
| **Account** | Every preference, backup/import, diagnostics, install and danger zone |
| **Docs** | Copy-ready commands for Kafka, NiFi, Spark and the offline replay |

## Features

### Themes and appearance
- **Light, dark and system** themes, persisted in `localStorage` and applied
  before first paint (no flash on reload).
- **High-contrast** variant for both themes.
- **Seven accents plus any custom colour**, six quick theme presets (Midnight,
  Ocean, Paper, Sunset, Forest, Rose), density, corner style,
  interface/monospace font and 85-120 % text size.
- **Frosted-glass transparency** switch and a global **animations off** switch.
- **Silent reload**: data updates in place -- no flicker, no entrance
  animations, no layout jump. The soft-refresh action re-renders without a
  single animation. Theme changes are instant by default too (an optional
  fade is one switch away).

### Live pipeline
- **Real live sources** (Account -> Data source) instead of the saved sample:
  - **Live Wikipedia**: the browser polls the public recent-changes API every
    10 s (CORS, no key, descriptive project only) and applies the same rules;
  - **Local pipeline**: `./run.sh bridge` streams the actual `wiki-deletions`
    Kafka topic to the page over SSE on port 8765 (the bridge URL is
    configurable in Account if that port is taken).
  The saved sample stays the offline default, and handles are still replaced
  with per-session pseudonyms before anything is counted.
- Start / pause / **step** / **finish instantly** / reset; six speeds including
  Instant.
- Console with kept/dropped filter, **find-in-console** with a live match
  count, configurable history and optional auto-scroll.
- Stats for seen, kept, dropped, keep rate, bytes removed and distinct editors;
  kept/dropped donut and reason chips.
- Per-window chart and table (5-minute tumbling windows, 10-minute watermark)
  aggregated the same way as the Spark job.
- **Window drill-down**: click a window to open exactly its alerts.
- **Live flow map**, **event-time window timeline**, **window heatmap** and
  **reason bars** -- every number computed from the records, not hard-coded.
- **Run insights**: biggest deletion, busiest window, most affected page,
  average size, editors, pages and sample span at a glance.
- **Decision map**: every saved record plotted by old vs new size on a
  square-root scale, with the assignment threshold and the no-change diagonal.
- **Affected pages treemap**: tile area is bytes removed per page; click a tile
  to search that page in Alerts.
- **Top affected pages** leaderboard across the whole run; click a page to
  search it in Alerts.

### Alerts explorer
- Search page titles, reasons and custom rule names.
- Reason filter (big deletion, blanked, mass removal, custom), minimum removed
  bytes, sort by time/bytes/page in either direction and a page-size selector.
- **Pin alerts** (persisted across reloads) and filter to pinned only.
- Row details dialog with copy-as-JSON, plus JSON and CSV export.
- Mobile tables turn into readable cards instead of horizontal scrolling.

### Data explorer
- Every saved record, kept or dropped, with search by page title and an
  All / Kept / Dropped filter.
- Sort by timestamp, removed bytes or page; 25 / 50 / 100 rows per page.
- Row details dialog for any record -- sizes, delta, verdict, reason, window --
  and the editor field is never shown.
- Import your own MediaWiki recent-changes JSON (or a plain array): handles are
  replaced with per-run keys and only safe fields are kept in memory. Go back
  to the bundled sample at any time.

### Rules builder
- **Threshold presets** (2 000 / 5 000 / 10 000 B) with the number of records
  each would keep, so the trade-off is visible before choosing.
- **Custom rules**: removed at least N bytes, removed at least N percent,
  removed at least N percent *and* M bytes, page left at most N bytes, or a
  blanked page. Enable, disable, **duplicate**, **reorder** or delete each one;
  they apply live after the three built-in rules.
- **Per-rule hit stats**: every rule shows how often it matches and how often
  it wins first -- and warns when an earlier rule always shadows it.
- **Rule profiles**: save the threshold and all custom rules under a name, then
  load or delete the profile in a click. Export the current set as JSON.
- **Rule test bench**: type `oldlen`/`newlen` and see every rule checked in
  priority order, with the first match shown as the final reason -- or fill it
  from the last or a random real record.

### Account and data
- Profile name/role (avatar initials only), default view, auto-start, speed,
  threshold, console history, auto-scroll, 24-hour clock, remember session,
  confirm destructive actions, show dropped records and sidebar mode.
- **Layout and comfort controls**: layout width, sidebar side (left/right),
  bottom navigation on phones, theme transition, toast messages, screen wake
  lock during a run, aggregation window and records per page.
- Desktop notifications, alert sound with volume, and a local weekly digest.
- Data source (saved sample, live Wikipedia, local Kafka bridge or an imported
  file) and pinned-alert reset.
- Export/import settings, export alerts, full backup, **Markdown session
  report**, copy diagnostics, install as an app, **check for a service-worker
  update**, reset settings and clear all local data.

### Mobile and accessibility
- Bottom navigation for the five primary destinations (plus More), a drawer
  with a close button, edge-swipe to open, swipe-to-close, scroll lock while
  open and safe-area padding. The quick bar can be hidden if you prefer.
- Details dialogs become bottom sheets on phones, within thumb reach.
- No horizontal page overflow down to 320 px in every view; the layout stacks
  cleanly and tables become cards.
- Skip link, focus rings, ARIA labels, keyboard shortcuts (`1`-`8`, `T`, `P`,
  `S`, `Shift R`, `[`, `M`, `?`, `Esc`) and a command palette (`Ctrl K` / `/`).

### Privacy and performance
- No external assets, fonts, analytics or network calls in the default mode;
  the optional live sources contact only the public Wikipedia API or your
  local bridge. Everything else runs from the local files and works offline.
- A service worker (network-first, cache fallback) keeps installs fresh and
  still works offline; it is registered over http/https and skipped on `file://`.
- A maskable 512 px icon plus 192/512 px PNG icons make the control room a
  proper installable app on desktop and Android.
- The bundled set is the full 100 000-record fallback
  (`scripts/fetch_website_demo.py --from-fallback`): 169 alerts across 50
  windows, deduplicated and pseudonymised.
- Aggregates only: editor handles are anonymous pseudonyms in the demo data and
  are never shown.
- No scrollbars anywhere -- content still scrolls with wheel, touch and
  keyboard.
- Rendering is batched per tick and the instant-finish action processes the
  whole fallback without per-record layout thrash.

## Test

`tests/test_website.py` checks the structure: no external resources, both
themes defined, scrollbars hidden, responsive breakpoints present, no duplicate
ids, every icon reference defined, the power tools wired (console search,
leaderboard, window drill-down, pins, session report, service worker), and --
when Node is installed -- that the JavaScript rules agree with the Python rules
on every demo record.

```bash
python3 -m pytest tests/test_website.py -q
```
