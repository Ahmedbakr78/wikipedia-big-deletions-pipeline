# Website -- Wiki Deletions Control Room

A static, dependency-free dashboard for the project. Open `index.html` in a
browser -- no build step, no server, no network calls.

```
website/
├── index.html            markup + inline SVG icon sprite
├── styles.css            design tokens, light/dark, responsive layout
├── app.js                theme engine, settings, live simulator, explorer
├── manifest.webmanifest  installable "app" metadata
├── icons/favicon.svg
└── data/
    ├── demo-records.json  privacy-safe records used by the simulator
    └── demo-records.js    the same data as a script (works from file://)
```

## Features

- **Light / dark / system theme** with five accent colours, persisted.
- **Mobile first**: the sidebar becomes a drawer below 960 px, tables scroll,
  the layout stacks down to 320 px.
- **No scrollbars** anywhere -- content still scrolls (keyboard, wheel, touch).
- **Silent reload**: data updates in place; no flicker, no entrance animations
  (and a global "animations off" switch for a fully static UI).
- **Live simulator**: the fallback records stream through the *same* rules as
  NiFi/Spark -- start / pause / step / reset, four speeds.
- **Rules playground**: type `oldlen`/`newlen` and see the verdict instantly.
- **Configurable threshold**: the big-deletion cutoff is adjustable from the
  Account panel and re-classifies the demo.
- **Collapsible sidebar** on desktop (icon rail), drawer on mobile.
- **Alerts explorer**: search, reason filter, sorting, JSON/CSV export.
- **Account panel**: profile, appearance, notifications, behaviour, backup,
  import/export, reset and clear-local-data.
- **Command palette** (`Ctrl K` or `/`) and keyboard shortcuts.
- **Local only**: settings live in `localStorage`; there is no server, no
  account and no telemetry.

## Test

`tests/test_website.py` checks the structure: no external resources, both
themes defined, scrollbars hidden, responsive breakpoints present, the rules
port matches the documented counts, and the demo data stays privacy-safe.
