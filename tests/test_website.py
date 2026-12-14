# احمد ابوبكر حنفى عبدالخالق
"""Static checks for the website.

No browser is needed: the HTML is parsed with the standard library, the CSS
and JS are checked for the promises made in the README, and -- when Node is
installed -- the JavaScript rules are executed and compared with the Python
rules on every demo record.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from html.parser import HTMLParser
from pathlib import Path

import pytest

import wiki_deletions_lib as rules

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "website"


class Collector(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.ids: list[str] = []
        self.symbols: set[str] = set()
        self.icon_refs: set[str] = set()
        self.external_assets: list[str] = []
        self.viewport = False

    def handle_starttag(self, tag: str, attrs) -> None:
        attr = dict(attrs)
        if "id" in attr:
            self.ids.append(attr["id"])
        if tag == "symbol" and "id" in attr:
            self.symbols.add(attr["id"])
        if tag == "use" and "href" in attr:
            self.icon_refs.add(attr["href"])
        if tag == "meta" and attr.get("name") == "viewport":
            self.viewport = True
        if tag in {"script", "link", "img", "iframe", "source", "video", "audio"}:
            url = attr.get("src") or attr.get("href") or ""
            if url.startswith(("http://", "https://", "//")):
                self.external_assets.append(url)


@pytest.fixture(scope="module")
def html() -> str:
    return (SITE / "index.html").read_text()


@pytest.fixture(scope="module")
def parsed(html) -> Collector:
    collector = Collector()
    collector.feed(html)
    return collector


@pytest.fixture(scope="module")
def css() -> str:
    return (SITE / "styles.css").read_text()


@pytest.fixture(scope="module")
def js() -> str:
    return (SITE / "app.js").read_text()


def test_required_files_exist():
    for name in ("index.html", "styles.css", "app.js", "manifest.webmanifest",
                 "icons/favicon.svg", "data/demo-records.json", "data/demo-records.js", "README.md"):
        assert (SITE / name).is_file(), name


def test_no_duplicate_ids(parsed):
    assert len(parsed.ids) == len(set(parsed.ids)), "duplicate id in index.html"


def test_every_icon_reference_is_defined(parsed):
    missing = {ref.lstrip("#") for ref in parsed.icon_refs} - parsed.symbols
    assert not missing, f"<use> points at undefined symbols: {missing}"


def test_no_external_assets(parsed):
    assert parsed.external_assets == [], "the app must load nothing from the network"


def test_css_loads_nothing_remote(css):
    assert "@import" not in css
    assert "url(http" not in css and "url(//" not in css


def test_mobile_viewport_is_declared(parsed):
    assert parsed.viewport


def test_light_and_dark_themes_are_defined(css, js):
    assert '[data-theme="dark"]' in css
    assert "prefers-color-scheme" in js, "the system theme is resolved in app.js"
    assert "prefers-reduced-motion" in css


def test_scrollbars_are_hidden_everywhere(css):
    assert "::-webkit-scrollbar" in css
    assert "scrollbar-width: none" in css


def test_responsive_layout_and_mobile_drawer(css):
    assert "@media (max-width: 960px)" in css
    assert ".sidebar.open" in css
    assert "transform: translateX(-105%)" in css


def test_theme_toggle_and_account_controls_exist(html):
    for needle in ('id="theme-toggle"', 'id="view-account"', 'id="accent-swatches"',
                   'id="density-seg"', 'id="font-scale"', 'id="motion-toggle"',
                   'id="silent-toggle"', 'id="settings-export"', 'id="clear-data"',
                   'id="threshold-range"', 'id="pg-oldlen"', 'id="pg-newlen"',
                   'id="collapse-btn"'):
        assert needle in html, needle


def test_threshold_and_sidebar_are_wired(css, js):
    assert '[data-sidebar="collapsed"]' in css
    assert "function applyThreshold" in js
    assert "applyThreshold()" in js
    assert "updatePlayground" in js
    assert "function updateRuleLabels" in js


def test_all_views_and_nav_links_are_present(html):
    for view in ("overview", "pipeline", "alerts", "features", "account", "docs"):
        assert f'id="view-{view}"' in html
    for view in ("overview", "pipeline", "alerts", "account", "docs"):
        assert f'data-view="{view}"' in html
    # Features is palette / "?" only -- its sidebar link was removed on request.
    assert 'data-view="features"' not in html


def test_js_ids_exist_in_html(html, js):
    """Every element app.js looks up must exist in the markup."""
    ids = sorted(set(re.findall(r'\$\("#([\w-]+)"', js)))
    html_ids = set(re.findall(r'id="([\w-]+)"', html))
    missing = [element for element in ids if element not in html_ids]
    assert not missing, f"app.js references ids missing from index.html: {missing}"


def test_silent_reload_is_the_default(html, js):
    assert 'id="silent-toggle" checked' in html
    assert "silentReload: true" in js


def test_console_updates_have_no_entrance_animation(js):
    # only when silent reload is explicitly turned off may a line fade in
    assert "!settings.silentReload && settings.motion" in js


def test_demo_data_is_privacy_safe():
    records = json.loads((SITE / "data" / "demo-records.json").read_text())["query"]["recentchanges"]
    assert records
    for record in records:
        user = str(record.get("user") or "")
        assert user.startswith("editor-") or user == "anonymous", user
        assert "comment" not in record, "edit comments can contain personal data"
        assert "pageid" not in record, "no need to store page ids"


def test_demo_records_js_matches_json():
    payload = json.loads((SITE / "data" / "demo-records.json").read_text())["query"]["recentchanges"]
    raw = (SITE / "data" / "demo-records.js").read_text()
    body = raw.split("window.DEMO_RECORDS =", 1)[1].strip().rstrip(";")
    assert json.loads(body) == payload


def test_demo_provenance_is_recorded(html, js):
    payload = json.loads((SITE / "data" / "demo-records.json").read_text())
    records = payload["query"]["recentchanges"]
    meta = payload["_meta"]
    assert meta["records"] == len(records)
    assert meta["source"].startswith("MediaWiki")
    assert len(meta["sha256"]) == 64
    assert "window.DEMO_META" in (SITE / "data" / "demo-records.js").read_text()
    assert 'id="provenance-sha"' in html
    assert "function renderProvenance" in js


def test_files_page_icons_are_defined():
    collector = Collector()
    collector.feed((SITE / "files.html").read_text())
    missing = {ref.lstrip("#") for ref in collector.icon_refs} - collector.symbols
    assert not missing, f"files.html uses undefined icons: {missing}"


def test_files_page_local_links_resolve():
    html = (SITE / "files.html").read_text()
    hrefs = re.findall(r'href="([^"]+)"', html)
    local = [h for h in hrefs if not h.startswith(("http://", "https://", "#"))]
    missing = [h for h in local if not (SITE / h.split("#", 1)[0]).resolve().exists()]
    assert not missing, f"broken local links in files.html: {missing}"


def test_sidebar_links_every_local_view(html):
    for view in ("overview", "pipeline", "alerts", "builder", "account", "docs"):
        assert f'data-view="{view}"' in html
    # Features stays available from the palette and the "?" shortcut.
    assert 'id="view-features"' in html
    assert 'data-view="features"' not in html
    # the two service UIs stay in the sidebar; the file links were removed on request
    assert "localhost:8443/nifi" in html
    assert "localhost:4040" in html
    assert 'href="files.html"' not in html
    assert "nav-details" not in html


def test_pwa_manifest_icons_exist():
    manifest = json.loads((SITE / "manifest.webmanifest").read_text())
    for icon in manifest["icons"]:
        assert (SITE / icon["src"]).is_file(), icon["src"]
    assert any(icon.get("purpose") == "maskable" for icon in manifest["icons"])
    assert (SITE / "sw.js").is_file()


def test_power_tools_are_wired(html, css, js):
    """Console search, window drill-down, leaderboard, pins and the session report."""
    for needle in ('id="console-search"', 'id="console-search-count"',
                   'id="page-leaderboard"', 'id="leaderboard-count"',
                   'id="alert-window-filter"', 'id="alert-window-clear"',
                   'id="alert-window-label"', 'id="alert-pinned-filter"',
                   'id="pinned-count"', 'id="report-export"'):
        assert needle in html, needle
    for needle in (".leaderboard", ".leader-row", ".filter-banner", ".pin-btn.active", ".console-search"):
        assert needle in css, needle
    for needle in ("function renderPageLeaderboard", "function applyConsoleSearch",
                   "function buildSessionReport", "function togglePin", "PINS_KEY"):
        assert needle in js, needle
    # offline install support
    assert (SITE / "sw.js").is_file()
    assert "serviceWorker" in js
    assert "navigator.serviceWorker.register" in js
    # the catalogue advertises them too
    for needle in ("Pinned alerts", "Window drill-down", "Top affected pages",
                   "Console search", "Session report"):
        assert needle in js, needle


NODE = shutil.which("node")
needs_node = pytest.mark.skipif(NODE is None, reason="Node.js is not installed")


@needs_node
def test_app_js_is_valid_javascript():
    result = subprocess.run([NODE, "--check", str(SITE / "app.js")], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


@needs_node
def test_js_rules_match_python_rules(tmp_path):
    """The website implements the same rules as NiFi/Spark; prove they agree."""
    records = json.loads((SITE / "data" / "demo-records.json").read_text())["query"]["recentchanges"]
    sample = json.loads((ROOT / "data" / "sample_known_records.json").read_text())["cases"]
    cases = []
    for record in records:
        decision = rules.classify(record)
        cases.append({"record": record, "keep": decision.keep, "reason": decision.reason})
    for case in sample:
        decision = rules.classify(case["record"])
        cases.append({"record": case["record"], "keep": decision.keep, "reason": decision.reason})

    cases_file = tmp_path / "cases.json"
    cases_file.write_text(json.dumps(cases))

    script = f"""
const rules = require({json.dumps(str(SITE / 'app.js'))});
const cases = require({json.dumps(str(cases_file))});
let bad = 0;
for (const c of cases) {{
  const d = rules.classify(c.record);
  if (d.keep !== c.keep || d.reason !== c.reason) {{
    bad++;
    console.error("mismatch", c.record.title, c.keep, c.reason, d.keep, d.reason);
  }}
}}
console.log(`checked ${{cases.length}} cases, ${{bad}} mismatches`);
process.exit(bad ? 1 : 0);
"""
    result = subprocess.run([NODE, "-e", script], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr


def test_data_explorer_is_wired(html, css, js):
    """Every record is browsable, with labels on the stacked mobile table."""
    for needle in ('id="view-records"', 'data-view="records"', 'id="records-table"',
                   'id="records-search"', 'id="records-filter"', 'id="records-prev"',
                   'id="records-next"', 'id="records-page-size"', 'id="records-sort"'):
        assert needle in html, needle
    for needle in ("function renderRecords", "function recordRows", "function openRecordDialog",
                   "recordRows()", "recordsPage"):
        assert needle in js, needle
    assert ".pager" in css
    assert "dataset.label" in js, "stacked table cells must carry a data-label"


def test_account_has_the_extra_controls(html, js):
    for needle in ('id="width-seg"', 'id="records-import"', 'id="records-import-btn"',
                   'id="records-sample-btn"', 'id="reset-pins"', 'id="data-source-count"'):
        assert needle in html, needle
    for needle in ("function importRecords", "function setRecordSource",
                   "function sanitizeRecords", "seg.dataset.width === settings.width"):
        assert needle in js, needle


def test_builder_supports_compound_rules(html, js):
    assert 'value="min-percent-bytes"' in html
    assert 'value="max-newlen"' in html
    assert 'id="custom-rule-value2"' in html
    for needle in ('rule.type === "min-percent-bytes"', 'rule.type === "max-newlen"'):
        assert needle in js, needle


def test_mobile_drawer_can_be_swiped_away(css, js):
    assert ".sidebar.dragging" in css
    assert '"touchstart"' in js
    assert '"touchmove"' in js
    assert "shouldClose" in js


def test_one_version_number_everywhere(html, js):
    match = re.search(r'const APP_VERSION = "([\d.]+)"', js)
    assert match, "APP_VERSION must be declared once"
    version = match.group(1)
    assert f'id="diag-version">{version}<' in html
    assert f'id="feature-version">{version}<' in html


def test_live_sources_are_wired(html, js):
    for needle in ('id="source-live-wiki"', 'id="source-kafka"', 'id="source-sample"',
                   'id="live-source-status"', 'id="bridge-url"'):
        assert needle in html, needle
    for needle in ("function setLiveMode", "function pollWiki", "function connectKafka",
                   "function bridgeUrl", "https://en.wikipedia.org/w/api.php",
                   'origin: "*"', "EventSource"):
        assert needle in js, needle
    assert "const BRIDGE_URL" not in js, "the bridge URL must be configurable"


def test_live_bridge_streams_kafka():
    bridge = (ROOT / "scripts" / "live_bridge.py").read_text()
    for needle in ("text/event-stream", "Access-Control-Allow-Origin",
                   "kafka-console-consumer.sh", "def _stream", "def _pump"):
        assert needle in bridge, needle


def test_live_flow_diagram_is_wired(html, js):
    for needle in ('id="flow-seen"', 'id="flow-kept"', 'id="flow-dropped"',
                   'id="flow-windows"', 'id="flow-pages"', 'id="flow-rate"', 'id="flow-mode"'):
        assert needle in html, needle
    assert '"flow-seen": demo.seen' in js


def test_live_analytics_diagrams_are_wired(html, js):
    for needle in ('id="throughput-spark"', 'id="throughput-line"', 'id="throughput-area"',
                   'id="size-bars"', 'id="editor-bars"'):
        assert needle in html, needle
    for needle in ("function sampleThroughput", "function renderThroughput",
                   "function renderSizeBars", "function renderEditorBars"):
        assert needle in js, needle


def test_docs_has_inline_diagrams(html):
    assert html.count('<svg class="diagram"') >= 3
    for needle in ('id="dgm-pipe-t"', 'id="dgm-rules-t"', 'id="dgm-win-t"'):
        assert needle in html


def test_live_visualisations_are_wired(html, css, js):
    """The live view has the flow map, window heatmap and run insights."""
    for needle in ('id="window-heatmap"', 'id="insight-grid"', 'id="insights-chip"',
                   'id="flow-seen"', 'id="flow-windows"'):
        assert needle in html, needle
    for needle in ("function renderInsights", "function drillIntoWindow",
                   "window-heatmap", "heat-cell"):
        assert needle in js, needle
    for needle in (".heatmap", ".heat-cell", ".insight-grid", ".insight-value"):
        assert needle in css, needle


def test_decision_map_and_page_treemap_are_wired(html, css, js):
    """Two more live diagrams: the rules scatter and the affected-pages treemap."""
    for needle in ('id="decision-map"', 'id="decision-map-chip"', 'id="dm-legend"',
                   'id="page-treemap"', 'id="treemap-chip"'):
        assert needle in html, needle
    for needle in ("function renderDecisionMap", "function renderPageTreemap",
                   "dm-kept", "dm-dropped", "decisionMapSignature"):
        assert needle in js, needle
    for needle in (".decision-map", ".dm-grid", ".dm-threshold", ".treemap rect", ".dm-legend"):
        assert needle in css, needle


def test_theme_buttons_do_not_carry_theme_tokens(html):
    """A button labelled Dark must not get the dark palette applied to itself."""
    assert html.count('data-theme="') == 1, "only the <html> element may set data-theme"
    for choice in ("light", "dark", "system"):
        assert f'data-theme-choice="{choice}"' in html
    assert "seg.dataset.themeChoice" in (SITE / "app.js").read_text()


def test_instant_theme_switch_is_the_default(css, js):
    assert "themeTransition: false" in js
    assert "function applyThemeChange" in js
    assert "theme-switching" in js
    assert 'data-theme-transition="off"' in css
    assert "html.theme-switching *" in css


def test_new_account_controls_are_wired(html, css, js):
    for needle in ('id="sidebar-side-seg"', 'data-sidebar-side="right"',
                   'id="theme-transition-toggle"', 'id="bottomnav-toggle"',
                   'id="toast-toggle"', 'id="wakelock-toggle"',
                   'id="update-check"', 'id="update-reload"', 'id="update-version"'):
        assert needle in html, needle
    for needle in ('[data-sidebar-side="right"]', '[data-bottom-nav="off"]'):
        assert needle in css, needle
    for needle in ("function requestWakeLock", "function releaseWakeLock",
                   "function checkForUpdates", "function applyUpdate",
                   "navigator.wakeLock.request"):
        assert needle in js, needle


def test_rule_profiles_and_rule_tools_are_wired(html, css, js):
    for needle in ('id="rule-profile-name"', 'id="rule-profile-save"',
                   'id="rule-profile-list"', 'id="rule-profile-count"',
                   'id="rules-export"', 'id="rules-import-btn"', 'id="rules-import"',
                   'id="bench-use-last"', 'id="bench-random"'):
        assert needle in html, needle
    for needle in ("function saveRuleProfile", "function loadRuleProfile",
                   "function renderRuleProfiles", "function ruleHitStats",
                   "function duplicateCustomRule", "function moveCustomRule",
                   "function exportRules", "function importRules"):
        assert needle in js, needle
    for needle in (".rule-profile", ".cr-stats", ".cr-actions"):
        assert needle in css, needle


def test_features_show_what_is_new(css, js):
    assert "feature-new-card" in js
    assert "badge-new" in js
    assert ".feature .badge-new" in css
    assert "newItems" in js


def test_edge_swipe_opens_the_drawer(js):
    assert "edgeStart" in js
    assert 'document.addEventListener("touchstart"' in js
    assert "dx > 52" in js


def test_new_accents_and_presets_exist(html, css):
    for accent in ("emerald", "indigo"):
        assert f'data-accent="{accent}"' in html
        assert f'.swatch.{accent}' in css
        assert f'[data-accent="{accent}"]' in css
    for preset in ("forest", "rose"):
        assert f'data-preset="{preset}"' in html


def test_mobile_layout_never_scrolls_sideways(css):
    assert "overflow-x: clip" in css
    assert ".toolbar > *, .toolbar-group > * { min-width: 0;" in css
    assert "flex-wrap: wrap" in css


def test_primary_buttons_keep_contrast(css):
    """White-on-accent fails for light accents; the strong shade and dark ink fix it."""
    assert "linear-gradient(135deg, var(--accent-strong)" in css
    assert '--accent-contrast: #081512' in css

