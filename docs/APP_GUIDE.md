<!-- احمد ابوبكر حنفى عبدالخالق -->
# Control room -- complete feature and controls guide

Everything the dashboard does, view by view, with the exact control names you
see on screen. The app is vanilla HTML/CSS/JS: no build step, no server, no
network requests. Open `website/index.html` (or `./run.sh website`).

## The eight views

| # | View | What it is for |
|---|---|---|
| 1 | **Overview** | The project explained: pipeline strip, fallback stats, the rules and a playground |
| 2 | **Live pipeline** | The simulator: stream the saved records through the same rules as NiFi and Spark |
| 3 | **Alerts** | Every kept record, searchable, sortable and exportable |
| 4 | **Data explorer** | Every saved record (kept or dropped), searchable, filterable and paged |
| 5 | **Rules builder** | Tune the threshold, add custom rules, save rule profiles, test any record against every rule |
| 6 | **Features** | The complete feature inventory (searchable) and the keyboard shortcuts |
| 7 | **Account** | Every setting, backup, diagnostics, install and the danger zone |
| 8 | **Docs** | Quick-start commands with copy buttons and links to the repository documents |

Navigate with the sidebar, the mobile bottom bar (below 960 px; swipe in from
the left edge to open the drawer), the command
palette or the number shortcuts `1`-`8`.

## Global chrome

- **Sidebar** -- full labels on desktop, collapsible to an icon rail with the
  button (or `[`); a drawer with a close button on mobile, closable with a left
  swipe. Focus moves into the drawer and returns to the menu button.
- **Bottom navigation** -- five primary destinations on phones.
- **Topbar** -- breadcrumb, UTC clock (12/24 h), search (command palette),
  theme toggle and the avatar (opens Account).
- **Command palette** -- `Ctrl K` or `/`; type to filter, arrows to move,
  `Enter` to run.
- **Toasts** -- short confirmations in the corner; they never block.
- **Silent reload** -- data and views update in place: no flicker, no entrance
  animations, no layout jump. Anything animated can be disabled entirely.
- **No scrollbars** -- content still scrolls, but scrollbars are hidden
  everywhere (desktop and mobile).
- **Offline & installable** -- no external assets; can be installed as an app
  from the browser (Account -> Install app).

## Overview

| Element | What it shows |
|---|---|
| Hero | Title, one-paragraph project explanation, buttons to the pipeline and docs |
| Pipeline strip | Public source -> NiFi -> Kafka -> Spark -> Console |
| Stat cards | Records in the fallback, alerts kept, records dropped, bytes removed |
| How the filter works | The three rules with their live threshold |
| Rules playground | Type `oldlen` and `newlen`; the verdict chip, the delta/percent detail and the threshold-sensitivity chart update instantly |
| Latest alerts | The last few kept records |
| Stack | The technologies used |

## Live pipeline

| Control | Action |
|---|---|
| **Start / Pause** | Run or pause the stream (`P`) |
| **Step** | Process exactly one record (`S`) |
| **Finish** | Process everything remaining at once |
| **Reset** | Clear the demo and start over (`Shift R`) |
| **Soft refresh** | Re-render in place, no animation |
| **Speed** | Instant, Max, Turbo, Fast, Normal, Slow |
| **Progress** | Bar and `processed / total` counter |

Stats: **Seen**, **Kept**, **Dropped**, **Keep rate**, **Bytes removed**,
**Editors**. Below them: the console (filter **All / Kept / Dropped**,
**Clear**), the kept-vs-dropped donut with reason chips, and the **Windows** bar
chart plus summary table (window, alerts, removed, pages, editors, top page).

More visualisations in the same view: the **live flow map** (per-stage
counters), the **event-time window timeline**, the **window heatmap** (one cell
per window, click to drill into its alerts), the **reason bars**, the
**run insights** panel (biggest deletion, busiest window, top page, average
size, editors, pages and sample span), the **decision map** (records by old vs
new size with the threshold line) and the **affected-pages treemap** (click a
tile to search that page in Alerts).

## Alerts

| Control | Action |
|---|---|
| Search | Match page title, reason or custom-rule name |
| **Min B** | Hide alerts that removed fewer bytes |
| Reason filter | All, Big deletion, Blanked, Mass removal, Custom |
| **Show** | 10, 25, 50 or All rows |
| **Sort** + direction | Newest, Removed or Page; toggle ascending/descending |
| **JSON / CSV** | Export the collected alerts |
| **Clear** | Empty the collected alerts (asks first, if enabled) |
| Details button | Opens the alert dialog: every field, **Copy JSON** |

## Data explorer

| Control | Action |
|---|---|
| Search | Match page titles |
| Verdict filter | All, Kept or Dropped |
| **Show** | 25, 50 or 100 rows per page |
| **Sort** | Timestamp, removed bytes or page |
| **Prev / Next** | Move through the pages |
| Page title | Opens the record dialog: timestamp, window, sizes, delta, verdict and reason |

## Rules builder

| Control | Action |
|---|---|
| **Threshold presets** | Sensitive (2 000 B), Balanced (5 000 B), Strict (10 000 B); each shows how many fallback records it keeps |
| **Custom rules** | Name + condition + value, then **Add rule**. Conditions: removed at least N bytes, removed at least N %, removed at least N % and M bytes, page left at most N bytes, or page is blanked. Each rule can be disabled (switch), moved up/down, duplicated or deleted |
| **Rule stats** | Under each rule: how often it matches and how often it is the first match. A warning appears when an earlier rule always shadows it |
| **Rule profiles** | Name the current threshold + custom rules and **Save profile**; load or delete a saved profile from the list; **Export rules** downloads them as JSON |
| **Rule test bench** | Enter `oldlen`/`newlen`: every rule is listed in priority order, the first match is highlighted and the verdict chip shows what the simulator would do. **Use last record** / **Random record** fill the sizes from real data |
| **Rule priority** | The deterministic order: big deletion, page blanked, mass removal, then custom rules |

Custom rules apply live to the simulator and are saved in `localStorage`.

## Features

Searchable inventory of everything the app and pipeline do, grouped
(Pipeline, Alert rules, The control room, Privacy), with the total count and
the keyboard-shortcut table.

## Account

### Profile
Display name and role -- used only for the avatar initials. Nothing leaves the
device.

### Appearance
Theme (light / dark / system), quick presets (Midnight, Ocean, Paper, Sunset,
Forest, Rose), accent (7 colours + any custom colour), density, layout width
(contained / wide), contrast (normal / high), sidebar (expanded / icon rail),
sidebar side (left / right), corners (rounded / soft / sharp), font (interface /
monospace), font size (85-120 %), animations, silent reload, theme transition,
bottom navigation, transparency.

### Notifications
Desktop notifications, alert sound, volume, weekly digest, toast messages.

### Data & behaviour
Default view, auto-start, default speed, aggregation window (1 / 5 / 15 min),
alert threshold (1 000-20 000 B), console history, console auto-scroll, show
dropped records, 24-hour clock, remember last session, confirm actions, keep
screen awake during a run.

### Data source
The bundled sample, the live Wikipedia API, the local Kafka bridge, or an
imported MediaWiki recent-changes JSON (or a plain array). The **Bridge URL**
field points the Local pipeline source at the `./run.sh bridge` address (any
host or port). Imported records live in memory only; handles are replaced with
per-run keys and only safe fields are kept. **Use bundled sample** restores the
original data.

### Backup
Export settings, import settings, export alerts, full backup (settings +
alerts, timestamped, versioned), session report.

### About & diagnostics
App version, storage used, demo records, collected alerts, current theme,
speed -- with **Copy diagnostics** and **Install app** (when the browser
offers it). The **App updates** card asks the service worker for a new version
and offers a reload when one is ready.

### Danger zone
**Clear local data**, **Reset settings** and **Reset pins** -- all ask first
unless you turned confirmation off.

## Docs

Copy-paste quick starts for the Kafka topic, the NiFi flow, Spark, the offline
replay, plus direct links to the repository documents.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl K` / `/` | Command palette |
| `1` ... `8` | Switch view |
| `T` | Toggle light / dark |
| `L` / `D` | Force light / dark |
| `P` | Start / pause the pipeline |
| `S` | Step one record |
| `Shift R` | Reset the demo |
| `[` | Collapse / expand the sidebar |
| `M` | Toggle animations |
| `?` | The shortcut list |
| `Esc` | Close palette / drawer / dialog |

## Where settings live

| Key | Contents |
|---|---|
| `wiki-deletions.settings.v1` | Every setting, custom rules, profile |
| `wiki-deletions.session.v1` | Demo progress `{index, threshold, signature}`, replayed on load only when the rules still match |

No cookies, no accounts, no telemetry. Clearing the two keys is exactly what
the danger zone does.
