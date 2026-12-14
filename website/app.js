// احمد ابوبكر حنفى عبدالخالق
/* ==========================================================================
   Wiki Deletions Control Room -- app.js
   No frameworks, no network, no trackers. Everything below is local.
   ========================================================================== */
"use strict";

const APP_VERSION = "1.14.0";

/* --------------------------------------------------------------------------
   Helpers
   -------------------------------------------------------------------------- */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const numberFmt = new Intl.NumberFormat("en-US");

function fmtInt(value) { return numberFmt.format(value); }

function humanBytes(value) {
  const sign = value < 0 ? "-" : "";
  let v = Math.abs(value);
  for (const unit of ["B", "KB", "MB", "GB"]) {
    if (v < 1024 || unit === "GB") {
      return unit === "B" ? `${sign}${v} B` : `${sign}${v.toFixed(1)} ${unit}`;
    }
    v /= 1024;
  }
  return `${sign}${v.toFixed(1)} GB`;
}

function toInt(value) {
  if (value === null || value === undefined || value === true || value === false) return null;
  if (typeof value === "number") return Number.isFinite(value) ? Math.trunc(value) : null;
  const text = String(value).trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function timeLabel(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--";
  return d.toISOString().slice(11, 16);
}

function windowLabel(startIso, minutes = RULES.windowMinutes) {
  const start = new Date(startIso);
  const end = new Date(start.getTime() + minutes * 60000);
  return `${start.toISOString().slice(11, 16)}-${end.toISOString().slice(11, 16)} UTC`;
}

function download(filename, content, type = "application/json") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    return true;
  }
}

/* --------------------------------------------------------------------------
   Storage + settings
   -------------------------------------------------------------------------- */
const SETTINGS_KEY = "wiki-deletions.settings.v1";
const SESSION_KEY = "wiki-deletions.session.v1";
const DIGEST_KEY = "wiki-deletions.digest.v1";

const DEFAULTS = {
  theme: "system",            // light | dark | system
  accent: "violet",           // violet | blue | teal | amber | rose | custom
  accentCustom: "#7c5cff",
  density: "comfortable",     // comfortable | compact
  width: "contained",         // contained | wide
  corners: "rounded",         // rounded | soft | sharp
  font: "ui",                 // ui | mono
  fontScale: 100,             // 85 .. 120
  motion: true,
  transparency: true,
  silentReload: true,
  themeTransition: false,    // fade colours on a theme change? false = instant
  sidebarSide: "left",       // left | right (desktop only)
  bottomNav: true,           // the quick bar on phones
  toasts: true,              // confirmation messages
  wakeLock: false,           // keep the screen awake during a run (if allowed)
  ruleProfiles: [],          // saved { id, name, threshold, customRules }
  notifications: false,
  sound: false,
  soundVolume: 30,            // 0 .. 100
  digest: true,
  autoStart: true,
  speed: 16,                 // ms between records (16 = Max, 0 = Instant)
  consoleLimit: 300,
  recordsPageSize: 50,       // rows per page in the Data explorer
  alertPageSize: "25",       // rows per page in the Alerts table
  threshold: 5000,            // big-deletion cutoff in bytes
  windowMinutes: 5,           // tumbling window for the demo (1 | 5 | 15)
  sidebarCollapsed: false,
  contrast: "normal",        // normal | high
  showDropped: true,
  customRules: [],           // [{ id, name, type, value, enabled }]
  defaultView: "overview",
  autoScroll: true,
  clock24: true,
  remember: true,
  confirmActions: true,
  displayName: "Ahmed Abobakr",
  role: "Pipeline engineer",
  bridgeUrl: "http://localhost:8765", // where ./run.sh bridge listens
};

function storageGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function storageSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

function storageRemove(key) {
  try { localStorage.removeItem(key); } catch { /* private mode */ }
}

let settings = { ...DEFAULTS, ...storageGet(SETTINGS_KEY, {}) };

const darkQuery = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-color-scheme: dark)")
  : { matches: false, addEventListener() {} };

function resolvedTheme() {
  return settings.theme === "system" ? (darkQuery.matches ? "dark" : "light") : settings.theme;
}

function saveSettings() { storageSet(SETTINGS_KEY, settings); }

function applySettings() {
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme();
  root.dataset.accent = settings.accent;
  root.dataset.density = settings.density;
  root.dataset.width = settings.width;
  root.dataset.contrast = settings.contrast;
  root.dataset.corners = settings.corners;
  root.dataset.font = settings.font;
  root.dataset.transparency = settings.transparency ? "on" : "off";
  root.dataset.motion = settings.motion ? "full" : "reduced";
  root.dataset.themeTransition = settings.themeTransition ? "on" : "off";
  root.dataset.sidebarSide = settings.sidebarSide === "right" ? "right" : "left";
  root.dataset.bottomNav = settings.bottomNav === false ? "off" : "on";
  root.dataset.sidebar = settings.sidebarCollapsed ? "collapsed" : "expanded";
  root.style.setProperty("--font-scale", String(settings.fontScale / 100));
  if (settings.accent === "custom") {
    root.style.setProperty("--accent", settings.accentCustom);
    root.style.setProperty("--accent-strong", `color-mix(in srgb, ${settings.accentCustom} 84%, black)`);
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-strong");
  }

  const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
  const meta = $('meta[name="theme-color"]');
  if (meta && bg) meta.setAttribute("content", bg);
}

/* --------------------------------------------------------------------------
   The rules -- an exact port of spark/wiki_deletions_lib.py
   -------------------------------------------------------------------------- */
const RULES = { threshold: 5000, massRatioPercent: 80, massMinBytes: 2000, windowMinutes: 5 };

const REASON_LABEL = {
  "big-deletion": "Big deletion",
  "page-blanked": "Page blanked",
  "mass-removal": "Mass removal",
  "custom": "Custom rule",
};

function activeCustomRules() {
  return (settings.customRules || []).filter((rule) => rule && rule.enabled !== false);
}

function ruleMatches(record, rule) {
  const oldlen = toInt(record.oldlen);
  const newlen = toInt(record.newlen);
  if (oldlen === null || newlen === null) return false;
  const delta = newlen - oldlen;
  if (delta >= 0) return false;
  const removed = -delta;
  if (rule.type === "blank") return newlen === 0;
  if (rule.type === "min-bytes") return removed >= Number(rule.value || 0);
  if (rule.type === "min-percent") return oldlen > 0 && removed * 100 >= oldlen * Number(rule.value || 0);
  if (rule.type === "min-percent-bytes") {
    return oldlen > 0
      && removed * 100 >= oldlen * Number(rule.value || 0)
      && removed >= Number(rule.value2 || 0);
  }
  if (rule.type === "max-newlen") return newlen <= Number(rule.value || 0);
  return false;
}

function classify(record, threshold = RULES.threshold, customRules = activeCustomRules()) {
  const oldlen = toInt(record.oldlen);
  const newlen = toInt(record.newlen);
  if (oldlen === null || newlen === null) return { keep: false, reason: null };
  const delta = newlen - oldlen;
  if (delta >= 0) return { keep: false, reason: null };
  if (delta <= -threshold) return { keep: true, reason: "big-deletion" };
  if (newlen === 0) return { keep: true, reason: "page-blanked" };
  if (
    oldlen > 0 &&
    newlen * 100 <= oldlen * (100 - RULES.massRatioPercent) &&
    delta <= -RULES.massMinBytes
  ) {
    return { keep: true, reason: "mass-removal" };
  }
  for (const rule of customRules) {
    if (rule && rule.enabled !== false && ruleMatches(record, rule)) {
      return { keep: true, reason: "custom", rule: rule.name };
    }
  }
  return { keep: false, reason: null };
}

function windowStart(iso, minutes = RULES.windowMinutes) {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return null;
  const size = minutes * 60000;
  return new Date(Math.floor(time / size) * size).toISOString();
}

/* --------------------------------------------------------------------------
   Demo engine
   -------------------------------------------------------------------------- */
const demo = {
  records: typeof window !== "undefined" && Array.isArray(window.DEMO_RECORDS) ? window.DEMO_RECORDS : [],
  index: 0,
  seen: 0,
  kept: 0,
  dropped: 0,
  bytes: 0,
  alerts: [],
  reasons: { "big-deletion": 0, "page-blanked": 0, "mass-removal": 0, "custom": 0 },
  windows: new Map(),
  editors: new Set(),
  histogram: new Array(6).fill(0),
  negatives: 0,
  timer: null,
  running: false,
};

const HIST_LABELS = ["< 1 KB", "1-2 KB", "2-5 KB", "5-10 KB", "10-20 KB", "20 KB+"];

function histogramBucket(removed) {
  if (removed < 1000) return 0;
  if (removed < 2000) return 1;
  if (removed < 5000) return 2;
  if (removed < 10000) return 3;
  if (removed < 20000) return 4;
  return 5;
}

const consoleEl = typeof document !== "undefined" ? $("#console") : null;

function addRecord(record) {
  const decision = classify(record);
  demo.seen += 1;
  demo.last = { record, decision };
  const eventMs = new Date(record.timestamp).getTime();
  if (Number.isFinite(eventMs)) {
    demo.maxEvent = Math.max(demo.maxEvent || 0, eventMs);
  }
  const oldlen = toInt(record.oldlen);
  const newlen = toInt(record.newlen);
  if (oldlen !== null && newlen !== null && newlen < oldlen) {
    demo.negatives += 1;
    demo.histogram[histogramBucket(oldlen - newlen)] += 1;
  }
  if (!decision.keep) {
    demo.dropped += 1;
    return decision;
  }
  const delta = newlen - oldlen;
  const start = windowStart(record.timestamp);
  const alert = {
    title: String(record.title || "(untitled)"),
    reason: decision.reason,
    rule: decision.rule || null,
    delta,
    removed: -delta,
    oldlen,
    newlen,
    timestamp: record.timestamp,
    window: start,
  };
  demo.kept += 1;
  demo.bytes += alert.removed;
  demo.alerts.push(alert);
  demo.reasons[decision.reason] = (demo.reasons[decision.reason] || 0) + 1;

  if (start) {
    let win = demo.windows.get(start);
    if (!win) {
      win = { start, alerts: 0, bytes: 0, pages: new Map() };
      demo.windows.set(start, win);
    }
    win.alerts += 1;
    win.bytes += alert.removed;
    win.editors = win.editors || new Set();
    win.editors.add(String(record.user || "anonymous"));
    const page = win.pages.get(alert.title) || { deletions: 0, bytes: 0 };
    page.deletions += 1;
    page.bytes += alert.removed;
    win.pages.set(alert.title, page);
    demo.editors.add(String(record.user || "anonymous"));
  }
  return decision;
}

function consoleLine(record, decision) {
  const line = document.createElement("p");
  line.className = `console-line ${decision.keep ? "keep" : "drop"}`;
  const time = timeLabel(record.timestamp);
  const tag = document.createElement("span");
  tag.className = "tag";
  tag.textContent = decision.keep ? "KEEP" : "drop";
  line.appendChild(document.createTextNode(`${time}  `));
  line.appendChild(tag);

  if (decision.keep) {
    const oldlen = toInt(record.oldlen) ?? 0;
    const newlen = toInt(record.newlen) ?? 0;
    const bytes = document.createElement("span");
    bytes.className = "bytes";
    bytes.textContent = humanBytes(newlen - oldlen).padStart(9);
    line.appendChild(bytes);
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = `  ${record.title}`;
    line.appendChild(title);
    const reason = document.createElement("span");
    reason.className = "reason";
    reason.textContent = `  [${decision.reason}]`;
    line.appendChild(reason);
  } else {
    line.appendChild(document.createTextNode(`  ${record.title || "(untitled)"}`));
  }
  return line;
}

function trimConsole() {
  while (consoleEl.children.length > settings.consoleLimit) consoleEl.removeChild(consoleEl.firstChild);
}

function appendConsole(record, decision) {
  if (!settings.showDropped && !decision.keep) return;
  const line = consoleLine(record, decision);
  if (!settings.silentReload && settings.motion) {
    line.style.opacity = "0";
    requestAnimationFrame(() => { line.style.opacity = "1"; });
  }
  consoleEl.appendChild(line);
  trimConsole();
  if ($("#console-search")?.value.trim()) applyConsoleSearch();
  if (settings.autoScroll) consoleEl.scrollTop = consoleEl.scrollHeight;
}

function applyConsoleSearch() {
  const input = $("#console-search");
  if (!input || !consoleEl) return;
  const query = input.value.trim().toLowerCase();
  let matches = 0;
  for (const line of consoleEl.children) {
    const hit = !query || line.textContent.toLowerCase().includes(query);
    line.hidden = !hit;
    if (hit && query) matches += 1;
  }
  const count = $("#console-search-count");
  if (count) count.textContent = query ? `${matches} match${matches === 1 ? "" : "es"}` : "";
}

function renderStats() {
  $("#live-seen").textContent = fmtInt(demo.seen);
  $("#live-kept").textContent = fmtInt(demo.kept);
  $("#live-dropped").textContent = fmtInt(demo.dropped);
  $("#live-bytes").textContent = humanBytes(demo.bytes);
  const keepRate = demo.seen ? (demo.kept / demo.seen) * 100 : 0;
  $("#live-rate").textContent = `${keepRate >= 10 ? Math.round(keepRate) : keepRate.toFixed(1)}%`;
  const editorsEl = $("#live-editors");
  if (editorsEl) editorsEl.textContent = fmtInt(demo.editors.size);

  const flow = {
    "flow-seen": demo.seen,
    "flow-kept": demo.kept,
    "flow-dropped": demo.dropped,
    "flow-windows": demo.windows.size,
    "flow-pages": new Set(demo.alerts.map((alert) => alert.title)).size,
  };
  for (const [id, value] of Object.entries(flow)) {
    const el = $(`#${id}`);
    if (el) el.textContent = fmtInt(value);
  }
  const flowRate = $("#flow-rate");
  if (flowRate) flowRate.textContent = `${keepRate >= 10 ? Math.round(keepRate) : keepRate.toFixed(1)}%`;
  const flowMode = $("#flow-mode");
  if (flowMode) flowMode.textContent = live.mode === "wiki" ? "Wikipedia API" : live.mode === "kafka" ? "Kafka pipeline" : "Saved sample";

  const total = demo.kept + demo.dropped;
  const pct = total ? Math.round((demo.kept / total) * 1000) / 10 : 0;
  $("#donut").style.setProperty("--kept", String(pct));
  $("#donut-kept").textContent = fmtInt(demo.kept);
  $("#donut-pct").textContent = String(pct).replace(/\.0$/, "");
  $("#legend-kept").textContent = fmtInt(demo.kept);
  $("#legend-dropped").textContent = fmtInt(demo.dropped);

  const reasons = $("#reason-list");
  reasons.replaceChildren();
  const entries = Object.entries(REASON_LABEL).filter(([key]) => demo.reasons[key]);
  if (!entries.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No alerts yet.";
    reasons.appendChild(p);
  } else {
    for (const [key, label] of entries) {
      const chip = document.createElement("span");
      chip.className = `chip ${key}`;
      chip.textContent = `${label} ${demo.reasons[key]}`;
      reasons.appendChild(chip);
    }
  }

  renderReasonBars();
  sampleThroughput();
  renderThroughput();
  renderSizeBars();
  renderEditorBars();
  renderRuleMix();
  renderCdf();

  const progress = demo.records.length ? Math.round((demo.index / demo.records.length) * 100) : 0;
  $("#progress-bar").style.width = `${progress}%`;
  $("#progress-label").textContent = `${demo.index} / ${demo.records.length}`;

  $("#nav-alert-count").textContent = fmtInt(demo.kept);
  $("#alerts-count-chip").textContent = `${fmtInt(demo.kept)} alerts`;
  renderDiagnostics();
}

function renderReasonBars() {
  const host = $("#reason-bars");
  if (!host) return;
  host.replaceChildren();
  const entries = Object.entries(REASON_LABEL);
  const max = Math.max(1, ...entries.map(([key]) => demo.reasons[key] || 0));
  for (const [key, label] of entries) {
    const count = demo.reasons[key] || 0;
    const row = document.createElement("div");
    row.className = "reason-bar";
    const name = document.createElement("span");
    name.textContent = label;
    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = `bar-fill ${key}`;
    fill.style.width = `${Math.round((count / max) * 100)}%`;
    track.appendChild(fill);
    const value = document.createElement("span");
    value.className = "rb-value";
    value.textContent = fmtInt(count);
    row.append(name, track, value);
    host.appendChild(row);
  }
}

function renderTimeline() {
  const host = $("#window-timeline");
  if (!host) return;
  host.replaceChildren();
  const startLabel = $("#timeline-start");
  const endLabel = $("#timeline-end");
  const chip = $("#timeline-chip");
  const windows = Array.from(demo.windows.values()).sort((a, b) => a.start.localeCompare(b.start));
  if (!windows.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "The event-time timeline appears here as windows close.";
    host.appendChild(p);
    if (startLabel) startLabel.textContent = "--:--";
    if (endLabel) endLabel.textContent = "--:--";
    if (chip) chip.textContent = "event time";
    return;
  }
  const shown = windows.slice(-40);
  const max = Math.max(...shown.map((win) => win.bytes), 1);
  const windowMs = RULES.windowMinutes * 60000;
  let previous = null;
  for (const win of shown) {
    if (previous) {
      const gap = new Date(win.start).getTime() - new Date(previous.start).getTime() - windowMs;
      if (gap >= windowMs) {
        const gapEl = document.createElement("span");
        gapEl.className = "tl-gap";
        gapEl.textContent = `+${Math.round(gap / 60000)}m`;
        host.appendChild(gapEl);
      }
    }
    const block = document.createElement("div");
    block.className = "tl-block";
    block.title = `${windowLabel(win.start)} · ${win.alerts} alerts · ${humanBytes(win.bytes)} · ${win.pages.size} pages`;
    const bar = document.createElement("span");
    bar.className = "tl-bar";
    bar.style.height = `${Math.max(8, Math.round((win.bytes / max) * 100))}%`;
    const label = document.createElement("small");
    label.textContent = win.start.slice(11, 16);
    block.append(bar, label);
    host.appendChild(block);
    previous = win;
  }
  const spanMinutes = Math.round(
    (new Date(windows[windows.length - 1].start).getTime() - new Date(windows[0].start).getTime()) / 60000);
  if (startLabel) startLabel.textContent = windows[0].start.slice(11, 16);
  if (endLabel) endLabel.textContent = windows[windows.length - 1].start.slice(11, 16);
  if (chip) chip.textContent = `${windows.length} windows · ${spanMinutes >= 60 ? `${Math.round(spanMinutes / 60)} h` : `${spanMinutes} min`} span`;
}

function drillIntoWindow(start) {
  windowFilter = start;
  showView("alerts");
  renderAlerts();
}

let heatmapSignature = "";

function renderHeatmap() {
  const host = $("#window-heatmap");
  if (!host) return;
  const windows = Array.from(demo.windows.values()).sort((a, b) => a.start.localeCompare(b.start));
  if (!windows.length) {
    heatmapSignature = "";
    host.replaceChildren();
    const span = document.createElement("span");
    span.className = "empty-row";
    span.textContent = "No windows yet.";
    host.appendChild(span);
    return;
  }
  const signature = windows.map((win) => `${win.start}:${win.bytes}:${win.alerts}:${win.pages.size}`).join("|");
  if (signature === heatmapSignature) return;
  heatmapSignature = signature;
  host.replaceChildren();
  const max = Math.max(...windows.map((win) => win.bytes), 1);
  for (const win of windows) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "heat-cell";
    const intensity = win.bytes / max;
    cell.style.background = `color-mix(in srgb, var(--accent) ${Math.round(14 + intensity * 86)}%, var(--bg-soft))`;
    cell.title = `${windowLabel(win.start)} \u00b7 ${win.alerts} alert${win.alerts === 1 ? "" : "s"} \u00b7 ${humanBytes(win.bytes)} \u00b7 ${win.pages.size} page${win.pages.size === 1 ? "" : "s"}`;
    cell.setAttribute("aria-label", cell.title);
    cell.addEventListener("click", () => drillIntoWindow(win.start));
    host.appendChild(cell);
  }
}

function renderHistogram() {
  const host = $("#delta-histogram");
  if (!host) return;
  host.replaceChildren();
  const total = demo.histogram.reduce((sum, count) => sum + count, 0);
  const chip = $("#histogram-chip");
  if (chip) chip.textContent = total ? `${fmtInt(total)} removals` : "square-root scale";
  if (!total) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No records processed yet.";
    host.appendChild(p);
    return;
  }
  const max = Math.max(...demo.histogram, 1);
  const thresholdBucket = histogramBucket(RULES.threshold);
  demo.histogram.forEach((count, index) => {
    const row = document.createElement("div");
    row.className = `hist-row${index === thresholdBucket ? " threshold" : ""}`;
    const label = document.createElement("span");
    label.className = "hist-label";
    label.textContent = HIST_LABELS[index];
    const track = document.createElement("div");
    track.className = "hist-track";
    const fill = document.createElement("div");
    fill.className = "hist-fill";
    fill.style.width = `${Math.max(2, Math.round(Math.sqrt(count / max) * 100))}%`;
    track.appendChild(fill);
    const value = document.createElement("span");
    value.className = "hist-value";
    value.textContent = fmtInt(count);
    if (index === thresholdBucket) {
      row.title = `The ${fmtInt(RULES.threshold)} B threshold falls in this bucket`;
      label.textContent += " \u25c0";
    }
    row.append(label, track, value);
    host.appendChild(row);
  });
}

function renderFunnel() {
  const host = $("#pipeline-funnel");
  if (!host) return;
  host.replaceChildren();
  const chip = $("#funnel-chip");
  if (chip) chip.textContent = `${demo.seen ? ((demo.kept / demo.seen) * 100).toFixed(1) : "0.0"}% kept`;
  const stages = [
    ["Records seen", demo.seen],
    ["Text removed", demo.negatives],
    ["Alerts kept", demo.kept],
  ];
  const max = Math.max(demo.seen, 1);
  for (const [label, value] of stages) {
    const row = document.createElement("div");
    row.className = "funnel-row";
    const top = document.createElement("div");
    top.className = "funnel-top";
    const name = document.createElement("span");
    name.className = "funnel-label";
    name.textContent = label;
    const amount = document.createElement("strong");
    amount.className = "funnel-value";
    amount.textContent = `${fmtInt(value)} \u00b7 ${(value / max * 100).toFixed(1)}%`;
    top.append(name, amount);
    const track = document.createElement("div");
    track.className = "funnel-track";
    const fill = document.createElement("div");
    fill.className = "funnel-fill";
    fill.style.width = `${Math.max(2, Math.round(Math.sqrt(value / max) * 100))}%`;
    track.appendChild(fill);
    row.append(top, track);
    host.appendChild(row);
  }
}

function renderCumulative() {
  const svg = $("#cumulative-chart");
  if (!svg) return;
  svg.replaceChildren();
  const chip = $("#cumulative-chip");
  if (chip) chip.textContent = `${fmtInt(demo.kept)} alerts`;
  const windows = Array.from(demo.windows.values()).sort((a, b) => a.start.localeCompare(b.start));
  if (!windows.length) return;
  const ns = "http://www.w3.org/2000/svg";
  let cumulative = 0;
  const points = windows.map((win, index) => {
    cumulative += win.alerts;
    const x = windows.length === 1 ? 150 : (index / (windows.length - 1)) * 300;
    const y = 74 - (cumulative / Math.max(demo.kept, 1)) * 64;
    return [x, y];
  });
  const area = document.createElementNS(ns, "path");
  area.setAttribute("d", `M0,78 L${points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" L")} L300,78 Z`);
  area.setAttribute("class", "spark-area-fill");
  const line = document.createElementNS(ns, "polyline");
  line.setAttribute("points", points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "));
  line.setAttribute("class", "spark-line");
  svg.append(area, line);
  const [lastX, lastY] = points[points.length - 1];
  const dot = document.createElementNS(ns, "circle");
  dot.setAttribute("cx", lastX.toFixed(1));
  dot.setAttribute("cy", lastY.toFixed(1));
  dot.setAttribute("r", "2.6");
  dot.setAttribute("class", "spark-dot");
  svg.appendChild(dot);
}

function renderEditorsChart() {
  const host = $("#editors-chart");
  if (!host) return;
  host.replaceChildren();
  const windows = Array.from(demo.windows.values())
    .filter((win) => win.alerts > 0)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(-12);
  const chip = $("#editors-chip");
  if (chip) chip.textContent = windows.length ? `${windows.length} windows` : "aggregate only";
  if (!windows.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No alert windows yet.";
    host.appendChild(p);
    return;
  }
  const max = Math.max(...windows.map((win) => (win.editors ? win.editors.size : 0)), 1);
  for (const win of windows) {
    const row = document.createElement("div");
    row.className = "chart-row";
    row.title = `${windowLabel(win.start)} \u00b7 ${win.alerts} alerts \u00b7 ${humanBytes(win.bytes)}`;
    const time = document.createElement("span");
    time.className = "bar-time";
    time.textContent = windowLabel(win.start);
    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    const editors = win.editors ? win.editors.size : 0;
    fill.style.width = `${Math.max(4, Math.round((editors / max) * 100))}%`;
    track.appendChild(fill);
    const label = document.createElement("span");
    label.className = "bar-label";
    label.textContent = `${fmtInt(editors)} ed`;
    row.append(time, track, label);
    host.appendChild(row);
  }
}

function renderAnalyticsDiagrams() {
  renderHistogram();
  renderFunnel();
  renderCumulative();
  renderEditorsChart();
}

function renderLastRecord() {
  const host = $("#last-record-body");
  const chip = $("#last-record-chip");
  if (!host) return;
  host.replaceChildren();
  if (!demo.last) {
    if (chip) { chip.className = "chip"; chip.textContent = "waiting for the stream"; }
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "Press Start to inspect each record as it flows through the rules.";
    host.appendChild(p);
    return;
  }
  const { record, decision } = demo.last;
  const oldlen = toInt(record.oldlen) ?? 0;
  const newlen = toInt(record.newlen) ?? 0;
  const delta = newlen - oldlen;
  const scale = Math.max(oldlen, newlen, 1);
  const oldPct = (oldlen / scale) * 100;
  const newPct = (newlen / scale) * 100;

  if (chip) {
    chip.className = `chip ${decision.keep ? decision.reason : ""}`;
    chip.textContent = decision.keep
      ? `kept · ${decision.reason === "custom" && decision.rule ? decision.rule : REASON_LABEL[decision.reason] || decision.reason}`
      : "dropped";
  }

  const title = document.createElement("p");
  title.className = "record-title";
  title.textContent = String(record.title || "(untitled)");

  const compare = document.createElement("div");
  compare.className = "size-compare";
  for (const [label, pct, cls] of [["old", oldPct, "old"], ["new", newPct, "new"]]) {
    const row = document.createElement("div");
    row.className = "size-row";
    const name = document.createElement("span");
    name.className = "size-label";
    name.textContent = label;
    const track = document.createElement("div");
    track.className = "size-track";
    const fill = document.createElement("div");
    fill.className = `size-fill ${cls}`;
    fill.style.width = `${cls === "new" && delta > 0 ? oldPct : pct}%`;
    track.appendChild(fill);
    if (cls === "new" && delta < 0) {
      const removed = document.createElement("div");
      removed.className = "size-fill removed";
      removed.style.width = `${oldPct - newPct}%`;
      track.appendChild(removed);
    } else if (cls === "new" && delta > 0) {
      const added = document.createElement("div");
      added.className = "size-fill added";
      added.style.width = `${newPct - oldPct}%`;
      track.appendChild(added);
    }
    const value = document.createElement("span");
    value.className = "size-value";
    value.textContent = humanBytes(cls === "old" ? oldlen : newlen);
    row.append(name, track, value);
    compare.appendChild(row);
  }

  const detail = document.createElement("dl");
  detail.className = "record-detail";
  const start = windowStart(record.timestamp);
  for (const [key, value] of [
    ["delta", `${delta > 0 ? "+" : ""}${fmtInt(delta)} B`],
    ["removed", humanBytes(Math.max(0, -delta))],
    ["window", start ? windowLabel(start) : "-"],
    ["event time", String(record.timestamp || "-")],
  ]) {
    const div = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = key;
    const dd = document.createElement("dd");
    dd.textContent = value;
    div.append(dt, dd);
    detail.appendChild(div);
  }
  host.append(title, compare, detail);
}

function renderWatermark() {
  const host = $("#watermark-gauge");
  const chip = $("#watermark-chip");
  if (!host) return;
  host.replaceChildren();
  const windows = Array.from(demo.windows.values());
  if (!windows.length || !demo.maxEvent) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "The watermark appears here once records flow.";
    host.appendChild(p);
    if (chip) chip.textContent = "--";
    return;
  }
  const watermark = demo.maxEvent - 10 * 60000;
  const first = Math.min(...windows.map((win) => new Date(win.start).getTime()));
  const span = Math.max(demo.maxEvent - first, 1);
  const rail = document.createElement("div");
  rail.className = "wm-rail";
  let closed = 0;
  for (const win of windows) {
    const start = new Date(win.start).getTime();
    const end = start + RULES.windowMinutes * 60000;
    const isClosed = end <= watermark;
    const tick = document.createElement("span");
    tick.className = `wm-tick ${isClosed ? "closed" : "open"}`;
    tick.style.left = `${Math.min(100, Math.max(0, ((start - first) / span) * 100))}%`;
    tick.title = `${windowLabel(win.start)} · ${isClosed ? "closed by the watermark" : "still open"}`;
    rail.appendChild(tick);
    if (isClosed) closed += 1;
  }
  const marker = document.createElement("span");
  marker.className = "wm-marker";
  marker.style.left = `${Math.min(100, Math.max(0, ((watermark - first) / span) * 100))}%`;
  marker.title = `watermark ${timeLabel(new Date(watermark).toISOString())} UTC`;
  rail.appendChild(marker);
  const scale = document.createElement("div");
  scale.className = "wm-scale";
  for (const [text, cls] of [
    [timeLabel(new Date(first).toISOString()), ""],
    [`watermark ${timeLabel(new Date(watermark).toISOString())}`, "wm-scale-mid"],
    [`head ${timeLabel(new Date(demo.maxEvent).toISOString())}`, "head"],
  ]) {
    const node = document.createElement("span");
    if (cls) node.className = cls;
    node.textContent = text;
    scale.appendChild(node);
  }
  host.append(rail, scale);
  if (chip) chip.textContent = `${closed} / ${windows.length} windows closed`;
}

function renderChartAndWindows() {
  const chart = $("#window-chart");
  const tbody = $("#window-table tbody");
  chart.replaceChildren();
  tbody.replaceChildren();
  renderTimeline();
  renderLastRecord();
  renderWatermark();
  renderHeatmap();
  renderAnalyticsDiagrams();

  const windows = Array.from(demo.windows.values()).sort((a, b) => a.start.localeCompare(b.start));
  if (!windows.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "Aggregates appear here as windows close.";
    chart.appendChild(p);
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    const td = document.createElement("td");
    td.colSpan = 6;
    td.textContent = "No windows closed yet.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const max = Math.max(...windows.map((w) => w.bytes), 1);
  for (const win of windows) {
    const row = document.createElement("div");
    row.className = "chart-row";
    const time = document.createElement("span");
    time.className = "bar-time";
    time.textContent = windowLabel(win.start);
    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.width = `${Math.max(4, Math.round((win.bytes / max) * 100))}%`;
    track.appendChild(fill);
    const label = document.createElement("span");
    label.className = "bar-label";
    label.textContent = humanBytes(win.bytes);
    row.append(time, track, label);
    chart.appendChild(row);

    const top = Array.from(win.pages.entries()).sort((a, b) => b[1].bytes - a[1].bytes)[0];
    const tr = document.createElement("tr");
    const cells = [
      [windowLabel(win.start), ""],
      [fmtInt(win.alerts), "num"],
      [humanBytes(win.bytes), "num"],
      [fmtInt(win.pages.size), "num"],
      [fmtInt(win.editors ? win.editors.size : 0), "num"],
      [top ? top[0] : "-", ""],
    ];
    const labels = ["Window", "Alerts", "Removed", "Pages", "Editors", "Top page"];
    cells.forEach(([text, cls], index) => {
      const td = document.createElement("td");
      if (cls) td.className = cls;
      td.dataset.label = labels[index] || "";
      if (index === 0) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "link-btn";
        button.textContent = text;
        button.title = "Show only this window in Alerts";
        button.addEventListener("click", () => drillIntoWindow(win.start));
        td.appendChild(button);
      } else {
        td.textContent = text;
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
}

function renderPageLeaderboard() {
  const host = $("#page-leaderboard");
  if (!host) return;
  host.replaceChildren();
  const pages = new Map();
  for (const alert of demo.alerts) {
    const page = pages.get(alert.title) || { deletions: 0, bytes: 0 };
    page.deletions += 1;
    page.bytes += alert.removed;
    pages.set(alert.title, page);
  }
  $("#leaderboard-count").textContent = `${pages.size} page${pages.size === 1 ? "" : "s"}`;
  const rows = Array.from(pages.entries()).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 8);
  if (!rows.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No pages yet -- run the live pipeline.";
    host.appendChild(p);
    return;
  }
  const max = rows[0][1].bytes || 1;
  for (const [title, data] of rows) {
    const row = document.createElement("div");
    row.className = "leader-row";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "leader-title";
    button.textContent = title;
    button.title = `Search ${title} in Alerts`;
    button.addEventListener("click", () => {
      $("#alert-search").value = title;
      showView("alerts");
      renderAlerts();
    });
    const track = document.createElement("div");
    track.className = "leader-track";
    const fill = document.createElement("div");
    fill.className = "leader-fill";
    fill.style.width = `${Math.max(4, Math.round((data.bytes / max) * 100))}%`;
    track.appendChild(fill);
    const bytes = document.createElement("span");
    bytes.className = "leader-bytes";
    bytes.textContent = `${humanBytes(data.bytes)} · ${data.deletions}`;
    row.append(button, track, bytes);
    host.appendChild(row);
  }
}

function renderInsights() {
  const host = $("#insight-grid");
  if (!host) return;
  const pages = new Map();
  for (const alert of demo.alerts) {
    const page = pages.get(alert.title) || { deletions: 0, bytes: 0 };
    page.deletions += 1;
    page.bytes += alert.removed;
    pages.set(alert.title, page);
  }
  const topPage = Array.from(pages.entries()).sort((a, b) => b[1].bytes - a[1].bytes)[0];
  const biggest = demo.alerts.reduce((best, alert) => (!best || alert.removed > best.removed ? alert : best), null);
  const busiest = Array.from(demo.windows.values()).sort((a, b) => b.bytes - a.bytes)[0];
  const average = demo.alerts.length ? Math.round(demo.bytes / demo.alerts.length) : 0;
  const span = datasetSpan();
  const reasons = Object.entries(demo.reasons).filter(([, count]) => count)
    .map(([key, count]) => `${count} ${key}`).join(" \u00b7 ") || "none yet";
  const hour = (value) => new Date(value).toISOString().slice(11, 16);
  const tiles = [
    { label: "Biggest deletion", value: biggest ? humanBytes(biggest.removed) : "-", note: biggest ? biggest.title : "no alerts yet", keep: true },
    { label: "Most affected page", value: topPage ? humanBytes(topPage[1].bytes) : "-", note: topPage ? `${topPage[0]} \u00b7 ${topPage[1].deletions} alerts` : "no pages yet" },
    { label: "Busiest window", value: busiest ? humanBytes(busiest.bytes) : "-", note: busiest ? windowLabel(busiest.start) : "no windows yet" },
    { label: "Average per alert", value: humanBytes(average), note: `${fmtInt(demo.alerts.length)} alerts` },
    { label: "Median deletion", value: humanBytes(percentile(alertSizes(), 0.5)), note: `p95 ${humanBytes(percentile(alertSizes(), 0.95))}` },
    { label: "Alerts per window", value: demo.windows.size ? (demo.alerts.length / demo.windows.size).toFixed(1) : "0", note: `${fmtInt(demo.windows.size)} windows closed` },
    { label: "Alerts by rule", value: fmtInt(demo.kept), note: reasons },
    { label: "Distinct editors", value: fmtInt(demo.editors.size), note: "one-way keys only" },
    { label: "Pages affected", value: fmtInt(pages.size), note: `${fmtInt(demo.windows.size)} windows` },
    { label: "Sample span", value: span ? `${((span.last - span.first) / 3600000).toFixed(1)} h` : "-", note: span ? `${hour(span.first)} \u2192 ${hour(span.last)} UTC \u00b7 ${fmtInt(demo.records.length)} records` : "no saved records" },
  ];
  host.replaceChildren();
  for (const tile of tiles) {
    const node = document.createElement("div");
    node.className = `insight${tile.keep ? " keep" : ""}`;
    const label = document.createElement("span");
    label.className = "insight-label";
    label.textContent = tile.label;
    const value = document.createElement("strong");
    value.className = "insight-value";
    value.textContent = tile.value;
    const note = document.createElement("small");
    note.className = "insight-note";
    note.textContent = tile.note;
    note.title = tile.note;
    node.append(label, value, note);
    host.appendChild(node);
  }
}

function renderDecisionMap() {
  const svg = $("#decision-map");
  if (!svg) return;
  const rows = recordIndex();
  const signature = `${rows.length}:${RULES.threshold}:${activeCustomRules().map((rule) => `${rule.id}:${rule.value}:${rule.value2 || 0}`).join(",")}`;
  if (signature === decisionMapSignature) return;
  decisionMapSignature = signature;
  svg.replaceChildren();

  const W = 520, H = 300, left = 48, right = 14, top = 14, bottom = 36;
  const plotW = W - left - right, plotH = H - top - bottom;
  let maxSize = 1;
  for (const row of rows) {
    if (row.oldlen !== null) maxSize = Math.max(maxSize, row.oldlen);
    if (row.newlen !== null) maxSize = Math.max(maxSize, row.newlen);
  }
  const px = (value) => left + Math.sqrt(Math.max(0, value) / maxSize) * plotW;
  const py = (value) => top + plotH - Math.sqrt(Math.max(0, value) / maxSize) * plotH;
  const add = (name, attrs, text) => {
    const node = svgNode(name, attrs);
    if (text !== undefined) node.textContent = text;
    svg.appendChild(node);
    return node;
  };

  for (let i = 0; i <= 4; i += 1) {
    add("line", { x1: left + (plotW * i) / 4, y1: top, x2: left + (plotW * i) / 4, y2: top + plotH, class: "dm-grid" });
    add("line", { x1: left, y1: top + (plotH * i) / 4, x2: left + plotW, y2: top + (plotH * i) / 4, class: "dm-grid" });
  }
  add("line", { x1: px(0), y1: py(0), x2: px(maxSize), y2: py(maxSize), class: "dm-diagonal" });
  add("line", {
    x1: px(RULES.threshold), y1: py(0),
    x2: px(maxSize), y2: py(Math.max(0, maxSize - RULES.threshold)),
    class: "dm-threshold",
  });

  add("text", { x: left - 8, y: top + plotH + 4, class: "dm-axis", "text-anchor": "end" }, "0");
  add("text", { x: left - 8, y: top + 4, class: "dm-axis", "text-anchor": "end" }, humanBytes(maxSize));
  add("text", { x: left + plotW, y: top + plotH + 16, class: "dm-axis", "text-anchor": "end" }, humanBytes(maxSize));
  add("text", { x: left + plotW / 2, y: H - 6, class: "dm-axis", "text-anchor": "middle" }, "oldlen (B) \u2192");
  add("text", {
    x: 12, y: top + plotH / 2, class: "dm-axis", "text-anchor": "middle",
    transform: `rotate(-90 12 ${top + plotH / 2})`,
  }, "newlen (B) \u2192");
  add("text", {
    x: px(maxSize) - 4, y: py(Math.max(0, maxSize - RULES.threshold)) - 6,
    class: "dm-label", "text-anchor": "end",
  }, `-${fmtInt(RULES.threshold)} B`);

  const kept = rows.filter((row) => row.decision.keep && row.oldlen !== null && row.newlen !== null);
  const rest = rows.filter((row) => !row.decision.keep && row.oldlen !== null && row.newlen !== null);
  const cap = Math.max(1, 420 - kept.length);
  const step = Math.max(1, Math.ceil(rest.length / cap));
  const sample = kept.slice();
  for (let i = 0; i < rest.length; i += step) sample.push(rest[i]);
  for (const row of sample) {
    const circle = add("circle", {
      cx: px(row.oldlen).toFixed(1), cy: py(row.newlen).toFixed(1),
      r: row.decision.keep ? 3.4 : 1.8,
      class: row.decision.keep ? "dm-kept" : "dm-dropped",
    });
    const title = svgNode("title");
    const verdict = row.decision.keep ? (REASON_LABEL[row.decision.reason] || row.decision.reason) : "dropped";
    title.textContent = `${row.record.title} \u00b7 ${fmtInt(row.oldlen)} \u2192 ${fmtInt(row.newlen)} B \u00b7 ${verdict}`;
    circle.appendChild(title);
  }
  const chip = $("#decision-map-chip");
  if (chip) chip.textContent = `${fmtInt(kept.length)} kept \u00b7 ${fmtInt(rest.length)} dropped`;
}

function renderPageTreemap() {
  const svg = $("#page-treemap");
  if (!svg) return;
  svg.replaceChildren();
  const pages = new Map();
  for (const alert of demo.alerts) {
    const page = pages.get(alert.title) || { deletions: 0, bytes: 0 };
    page.deletions += 1;
    page.bytes += alert.removed;
    pages.set(alert.title, page);
  }
  const chip = $("#treemap-chip");
  if (chip) chip.textContent = `${fmtInt(pages.size)} page${pages.size === 1 ? "" : "s"}`;
  if (!pages.size) {
    const text = svgNode("text", { x: 260, y: 150, class: "dm-axis", "text-anchor": "middle" });
    text.textContent = "Run the pipeline to map the affected pages.";
    svg.appendChild(text);
    return;
  }
  const entries = Array.from(pages.entries()).sort((a, b) => b[1].bytes - a[1].bytes);
  const top = entries.slice(0, 10);
  const rest = entries.slice(10);
  if (rest.length) {
    top.push([`${rest.length} more page${rest.length === 1 ? "" : "s"}`, {
      bytes: rest.reduce((sum, [, data]) => sum + data.bytes, 0),
      deletions: rest.reduce((sum, [, data]) => sum + data.deletions, 0),
      grouped: true,
    }]);
  }
  const total = top.reduce((sum, [, data]) => sum + data.bytes, 0) || 1;
  const W = 520, H = 300;
  let x = 0, y = 0, w = W, h = H, vertical = true;
  top.forEach(([title, data], index) => {
    const share = data.bytes / total;
    const rw = vertical ? w * share : w;
    const rh = vertical ? h : h * share;
    const rect = svgNode("rect", {
      x: x.toFixed(1), y: y.toFixed(1),
      width: Math.max(0, rw - 1.5).toFixed(1), height: Math.max(0, rh - 1.5).toFixed(1),
      rx: 4, fill: "var(--accent)",
      "fill-opacity": Math.max(0.34, 0.92 - index * 0.055).toFixed(2),
    });
    const tip = svgNode("title");
    tip.textContent = `${title} \u00b7 ${humanBytes(data.bytes)} \u00b7 ${fmtInt(data.deletions)} alert${data.deletions === 1 ? "" : "s"}`;
    rect.appendChild(tip);
    if (!data.grouped) {
      rect.addEventListener("click", () => {
        $("#alert-search").value = title;
        showView("alerts");
        renderAlerts();
      });
    }
    svg.appendChild(rect);
    if (rw > 78 && rh > 30) {
      const room = Math.floor((rw - 12) / 6.2);
      const short = title.length > room ? `${title.slice(0, Math.max(5, room - 1))}\u2026` : title;
      const name = svgNode("text", { x: (x + 7).toFixed(1), y: (y + 16).toFixed(1) });
      name.textContent = short;
      const sub = svgNode("text", { x: (x + 7).toFixed(1), y: (y + 29).toFixed(1), class: "tm-sub" });
      sub.textContent = humanBytes(data.bytes);
      svg.append(name, sub);
    }
    if (vertical) { x += rw; w -= rw; } else { y += rh; h -= rh; }
    vertical = !vertical;
  });
}

/* --------------------------------------------------------------------------
   Live analytics -- throughput sparkline, removal-size histogram, editor bars
   -------------------------------------------------------------------------- */
const throughput = { samples: [], lastSeen: 0, lastTime: 0 };

function sampleThroughput() {
  const now = performance.now();
  if (!throughput.lastTime) {
    throughput.lastTime = now;
    throughput.lastSeen = demo.seen;
    return;
  }
  const elapsed = (now - throughput.lastTime) / 1000;
  if (elapsed < 0.2) return;
  const rate = Math.max(0, (demo.seen - throughput.lastSeen) / elapsed);
  throughput.samples.push(rate);
  if (throughput.samples.length > 60) throughput.samples.shift();
  throughput.lastSeen = demo.seen;
  throughput.lastTime = now;
}

function renderThroughput() {
  const line = $("#throughput-line");
  const area = $("#throughput-area");
  if (!line || !area) return;
  const values = throughput.samples;
  const width = 300;
  const height = 64;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const points = values.map((value, index) => [
    index * step,
    height - 2 - (value / max) * (height - 8),
  ]);
  const path = points
    .map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(" ");
  line.setAttribute("d", path);
  area.setAttribute("d", values.length ? `${path} L ${width} ${height} L 0 ${height} Z` : "");
  const now = $("#throughput-now");
  if (now) now.textContent = `${fmtInt(Math.round(values[values.length - 1] || 0))} records/s`;
}

const SIZE_BUCKETS = [
  { label: "< 5 KB", max: 5000 },
  { label: "5-10", max: 10000 },
  { label: "10-25", max: 25000 },
  { label: "25-50", max: 50000 },
  { label: "50-100", max: 100000 },
  { label: "100 KB+", max: Infinity },
];

function renderSizeBars() {
  const host = $("#size-bars");
  if (!host) return;
  host.replaceChildren();
  const counts = SIZE_BUCKETS.map(() => 0);
  for (const alert of demo.alerts) {
    const index = SIZE_BUCKETS.findIndex((bucket) => alert.removed < bucket.max);
    counts[index >= 0 ? index : SIZE_BUCKETS.length - 1] += 1;
  }
  const max = Math.max(1, ...counts);
  SIZE_BUCKETS.forEach((bucket, index) => {
    const column = document.createElement("div");
    column.className = "size-col";
    column.title = `${bucket.label}: ${counts[index]}`;
    const value = document.createElement("span");
    value.className = "size-value";
    value.textContent = counts[index] || "";
    const bar = document.createElement("span");
    bar.className = "size-bar";
    bar.style.height = `${Math.round((counts[index] / max) * 100)}%`;
    const label = document.createElement("span");
    label.className = "size-label";
    label.textContent = bucket.label;
    column.append(value, bar, label);
    host.appendChild(column);
  });
}

function renderEditorBars() {
  const host = $("#editor-bars");
  if (!host) return;
  host.replaceChildren();
  const windows = Array.from(demo.windows.values())
    .sort((a, b) => b.alerts - a.alerts)
    .slice(0, 5);
  if (!windows.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No windows yet.";
    host.appendChild(p);
    return;
  }
  const max = Math.max(...windows.map((win) => win.alerts), 1);
  for (const win of windows) {
    const row = document.createElement("div");
    row.className = "editor-row";
    const time = document.createElement("span");
    time.className = "editor-time";
    time.textContent = new Date(win.start).toISOString().slice(11, 16);
    const track = document.createElement("span");
    track.className = "editor-track";
    const fill = document.createElement("span");
    fill.className = "editor-fill";
    fill.style.width = `${Math.round((win.alerts / max) * 100)}%`;
    track.appendChild(fill);
    const count = document.createElement("span");
    count.className = "editor-count";
    count.textContent = `${win.alerts} alerts \u00b7 ${win.editors ? win.editors.size : 0} ed`;
    row.append(time, track, count);
    host.appendChild(row);
  }
}

/* Rule mix, removal CDF and page treemap -------------------------------- */
const MIX_REASONS = ["big-deletion", "page-blanked", "mass-removal", "custom"];

function alertSizes() {
  return demo.alerts.map((alert) => alert.removed).sort((a, b) => a - b);
}

function percentile(sorted, share) {
  if (!sorted.length) return 0;
  const index = (sorted.length - 1) * share;
  const low = Math.floor(index);
  const high = Math.ceil(index);
  return Math.round(sorted[low] + (sorted[high] - sorted[low]) * (index - low));
}

function svgNode(name, attrs = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function renderRuleMix() {
  const host = $("#rule-mix");
  if (!host) return;
  host.replaceChildren();
  const mix = new Map();
  for (const alert of demo.alerts) {
    const row = mix.get(alert.window) || {};
    row[alert.reason] = (row[alert.reason] || 0) + 1;
    mix.set(alert.window, row);
  }
  const rows = Array.from(mix.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
  const chip = $("#mix-chip");
  if (chip) chip.textContent = rows.length ? `${rows.length} of ${mix.size} windows` : "last 12 windows";
  if (!rows.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No windows yet.";
    host.appendChild(p);
    return;
  }
  const max = Math.max(...rows.map(([, counts]) => Object.values(counts).reduce((a, b) => a + b, 0)), 1);
  for (const [start, counts] of rows) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const row = document.createElement("div");
    row.className = "mix-row";
    row.title = `${windowLabel(start)} \u00b7 ${total} alert${total === 1 ? "" : "s"}`;
    const time = document.createElement("span");
    time.textContent = start.slice(11, 16);
    const track = document.createElement("span");
    track.className = "mix-track";
    track.style.width = `${Math.max(3, Math.round((total / max) * 100))}%`;
    for (const reason of MIX_REASONS) {
      const count = counts[reason] || 0;
      if (!count) continue;
      const segment = document.createElement("span");
      segment.className = `mix-seg ${reason}`;
      segment.style.flexGrow = String(count);
      segment.title = `${reason}: ${count}`;
      track.appendChild(segment);
    }
    const value = document.createElement("span");
    value.textContent = fmtInt(total);
    row.append(time, track, value);
    host.appendChild(row);
  }
}

function renderCdf() {
  const svg = $("#cdf-chart");
  if (!svg) return;
  svg.replaceChildren();
  const sizes = alertSizes();
  const chip = $("#cdf-chip");
  if (chip) chip.textContent = `${fmtInt(sizes.length)} alerts`;
  const maxLabel = $("#cdf-max");
  if (maxLabel) maxLabel.textContent = sizes.length ? humanBytes(sizes[sizes.length - 1]) : "--";
  if (!sizes.length) return;
  const width = 300;
  const height = 120;
  const pad = 8;
  const low = Math.log10(Math.max(1, sizes[0]));
  const high = Math.log10(Math.max(sizes[sizes.length - 1], Math.pow(10, low + 1)));
  const x = (value) => pad + ((Math.log10(Math.max(value, 1)) - low) / (high - low || 1)) * (width - pad * 2);
  const y = (share) => height - pad - share * (height - pad * 2);
  for (const share of [0.25, 0.5, 0.75]) {
    svg.appendChild(svgNode("line", { x1: pad, x2: width - pad, y1: y(share), y2: y(share), class: "cdf-grid" }));
  }
  const points = [[pad, y(0)]];
  sizes.forEach((value, index) => points.push([x(value), y((index + 1) / sizes.length)]));
  const d = points.map(([px, py], index) => `${index ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  svg.appendChild(svgNode("path", { d, class: "cdf-line" }));
  const p95 = percentile(sizes, 0.95);
  svg.appendChild(svgNode("circle", { cx: x(p95), cy: y(0.95), r: 3, class: "cdf-dot" }));
}

let alertDir = "desc";
let windowFilter = null;
let pinnedOnly = false;
const PINS_KEY = "wiki-deletions.pins.v1";
const pinned = new Set(storageGet(PINS_KEY, []));

function alertId(alert) {
  return [alert.timestamp, alert.title, alert.oldlen, alert.newlen, alert.reason].join("|");
}

function savePins() { storageSet(PINS_KEY, Array.from(pinned)); }

function togglePin(id) {
  if (pinned.has(id)) pinned.delete(id);
  else pinned.add(id);
  savePins();
  renderAlerts();
}

function alertMatches(alert) {
  const query = $("#alert-search").value.trim().toLowerCase();
  const reason = $("#reason-filter .seg.active")?.dataset.reason || "all";
  const minBytes = toInt($("#alert-min-bytes").value) || 0;
  if (alert.removed < minBytes) return false;
  if (reason !== "all" && alert.reason !== reason) return false;
  if (windowFilter && alert.window !== windowFilter) return false;
  if (pinnedOnly && !pinned.has(alertId(alert))) return false;
  if (!query) return true;
  const haystack = [alert.title, alert.reason, REASON_LABEL[alert.reason], alert.rule].filter(Boolean).join(" ").toLowerCase();
  return haystack.includes(query);
}

function renderAlerts() {
  const banner = $("#alert-window-filter");
  if (banner) {
    banner.hidden = !windowFilter;
    if (windowFilter) $("#alert-window-label").textContent = windowLabel(windowFilter);
  }
  const pinnedButton = $("#alert-pinned-filter");
  if (pinnedButton) {
    pinnedButton.setAttribute("aria-pressed", String(pinnedOnly));
    $("#pinned-count").textContent = String(pinned.size);
  }

  const sort = $("#alert-sort").value;
  let rows = demo.alerts.filter(alertMatches).slice();
  const dir = alertDir === "desc" ? -1 : 1;
  if (sort === "bytes") rows.sort((a, b) => (a.removed - b.removed) * dir);
  else if (sort === "title") rows.sort((a, b) => a.title.localeCompare(b.title) * dir);
  else rows.sort((a, b) => (new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()) * dir);
  const pageSize = $("#alert-page-size").value;
  if (pageSize !== "all") rows = rows.slice(0, Number(pageSize));

  const tbody = $("#alert-table tbody");
  tbody.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    const td = document.createElement("td");
    td.colSpan = 6;
    td.textContent = demo.alerts.length ? "No alert matches the filter." : "No alerts yet. Run the live pipeline first.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }
  for (const alert of rows) {
    const tr = document.createElement("tr");
    const id = alertId(alert);
    if (pinned.has(id)) tr.className = "pinned";
    const cells = [
      [alert.window ? windowLabel(alert.window) : timeLabel(alert.timestamp), "", "Window"],
      [alert.title, "alert-title", "Page"],
      [null, "reason-cell", "Reason"],
      [humanBytes(alert.removed), "num", "Removed"],
      [`${fmtInt(alert.oldlen)} -> ${fmtInt(alert.newlen)}`, "num hide-sm", "Old -> New"],
    ];
    for (const [text, cls, label] of cells) {
      const td = document.createElement("td");
      if (cls) td.className = cls;
      if (label) td.dataset.label = label;
      if (text === null) {
        const chip = document.createElement("span");
        chip.className = `chip ${alert.reason}`;
        chip.textContent = alert.reason === "custom" && alert.rule
          ? `${REASON_LABEL.custom} · ${alert.rule}`
          : REASON_LABEL[alert.reason] || alert.reason;
        td.appendChild(chip);
      } else {
        td.textContent = text;
      }
      tr.appendChild(td);
    }
    const actionTd = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "alert-actions";
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = `icon-btn pin-btn${pinned.has(id) ? " active" : ""}`;
    pin.title = pinned.has(id) ? "Unpin alert" : "Pin alert";
    pin.setAttribute("aria-label", `${pinned.has(id) ? "Unpin" : "Pin"} ${alert.title}`);
    pin.setAttribute("aria-pressed", String(pinned.has(id)));
    pin.innerHTML = '<svg class="icon"><use href="#i-star"/></svg>';
    pin.addEventListener("click", () => togglePin(id));
    const details = document.createElement("button");
    details.type = "button";
    details.className = "icon-btn";
    details.title = "Alert details";
    details.setAttribute("aria-label", `Details for ${alert.title}`);
    details.innerHTML = '<svg class="icon"><use href="#i-more"/></svg>';
    details.addEventListener("click", () => openAlertDialog(alert));
    actions.append(pin, details);
    actionTd.appendChild(actions);
    tr.appendChild(actionTd);
    tbody.appendChild(tr);
  }
}

/* --------------------------------------------------------------------------
   Data explorer -- every saved record, browsable
   -------------------------------------------------------------------------- */
let recordsPage = 0;

function recordIndex() {
  if (recordIndexCache) return recordIndexCache;
  const customRules = activeCustomRules();
  recordIndexCache = demo.records.map((record, index) => {
    const decision = classify(record, RULES.threshold, customRules);
    const oldlen = toInt(record.oldlen);
    const newlen = toInt(record.newlen);
    return {
      record, index, decision, oldlen, newlen,
      removed: oldlen !== null && newlen !== null ? Math.max(0, oldlen - newlen) : 0,
      time: new Date(record.timestamp).getTime() || 0,
    };
  });
  return recordIndexCache;
}

function recordRows() {
  const query = ($("#records-search")?.value || "").trim().toLowerCase();
  const verdict = $("#records-filter .seg.active")?.dataset.verdict || "all";
  const sort = $("#records-sort")?.value || "time";
  const rows = [];
  for (const row of recordIndex()) {
    if (verdict === "keep" && !row.decision.keep) continue;
    if (verdict === "drop" && row.decision.keep) continue;
    if (query && !String(row.record.title || "").toLowerCase().includes(query)) continue;
    rows.push(row);
  }
  if (sort === "bytes") rows.sort((a, b) => b.removed - a.removed);
  else if (sort === "title") rows.sort((a, b) => String(a.record.title || "").localeCompare(String(b.record.title || "")));
  else rows.sort((a, b) => a.time - b.time);
  return rows;
}

function openRecordDialog(row) {
  const { record, decision, oldlen, newlen } = row;
  const start = windowStart(record.timestamp);
  $("#alert-dialog-title").textContent = String(record.title || "(untitled)");
  const body = $("#alert-dialog-body");
  body.replaceChildren();
  const list = document.createElement("dl");
  list.className = "about-list";
  const fields = [
    ["Timestamp", record.timestamp || "-"],
    ["Window", start ? windowLabel(start) : "-"],
    ["Old size", oldlen === null ? "-" : `${fmtInt(oldlen)} B`],
    ["New size", newlen === null ? "-" : `${fmtInt(newlen)} B`],
    ["Delta", oldlen === null || newlen === null ? "-" : `${fmtInt(newlen - oldlen)} B`],
    ["Verdict", decision.keep ? "keep" : "drop"],
    ["Reason", decision.keep ? (REASON_LABEL[decision.reason] || decision.reason) : "-"],
  ];
  for (const [key, value] of fields) {
    const div = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = key;
    const dd = document.createElement("dd");
    dd.textContent = value;
    div.append(dt, dd);
    list.appendChild(div);
  }
  body.appendChild(list);
  dialogAlert = {
    title: String(record.title || "(untitled)"),
    reason: decision.keep ? decision.reason : "dropped",
    oldlen, newlen,
    removed: oldlen !== null && newlen !== null ? Math.max(0, oldlen - newlen) : 0,
    timestamp: record.timestamp || null,
    window: start,
  };
  const dialog = $("#alert-dialog");
  if (!dialog.open) {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
}

function renderRecords() {
  const tbody = $("#records-table tbody");
  if (!tbody) return;
  const rows = recordRows();
  const size = Number($("#records-page-size")?.value) || 50;
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  recordsPage = Math.max(0, Math.min(recordsPage, pageCount - 1));
  const slice = rows.slice(recordsPage * size, (recordsPage + 1) * size);

  $("#records-count-chip").textContent = `${fmtInt(rows.length)} record${rows.length === 1 ? "" : "s"}`;
  $("#records-page-label").textContent = `Page ${recordsPage + 1} / ${pageCount} \u00b7 ${fmtInt(rows.length)} records`;
  const jump = $("#records-page-jump");
  if (jump) { jump.max = String(pageCount); jump.value = String(recordsPage + 1); }
  $("#records-prev").disabled = recordsPage === 0;
  $("#records-next").disabled = recordsPage >= pageCount - 1;

  tbody.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    const td = document.createElement("td");
    td.colSpan = 5;
    td.textContent = demo.records.length ? "No record matches the filter." : "No records loaded.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }
  const labels = ["Time", "Page", "Old -> New", "Removed", "Verdict"];
  for (const row of slice) {
    const tr = document.createElement("tr");
    const time = document.createElement("td");
    time.dataset.label = labels[0];
    time.textContent = timeLabel(row.record.timestamp);
    const title = document.createElement("td");
    title.dataset.label = labels[1];
    const open = document.createElement("button");
    open.type = "button";
    open.className = "link-btn";
    open.textContent = String(row.record.title || "(untitled)");
    open.title = "Open record details";
    open.addEventListener("click", () => openRecordDialog(row));
    title.appendChild(open);
    const sizes = document.createElement("td");
    sizes.dataset.label = labels[2];
    sizes.className = "num hide-sm";
    sizes.textContent = `${fmtInt(row.oldlen ?? 0)} -> ${fmtInt(row.newlen ?? 0)}`;
    const removed = document.createElement("td");
    removed.dataset.label = labels[3];
    removed.className = "num";
    removed.textContent = humanBytes(row.removed);
    const verdict = document.createElement("td");
    verdict.dataset.label = labels[4];
    const chip = document.createElement("span");
    chip.className = `chip ${row.decision.keep ? row.decision.reason : ""}`;
    chip.textContent = row.decision.keep ? (REASON_LABEL[row.decision.reason] || row.decision.reason) : "dropped";
    verdict.appendChild(chip);
    tr.append(time, title, sizes, removed, verdict);
    tbody.appendChild(tr);
  }
}

function renderMiniAlerts() {
  const list = $("#mini-alerts");
  list.replaceChildren();
  if (!demo.alerts.length) {
    const li = document.createElement("li");
    li.className = "empty-row";
    li.textContent = "Run the live pipeline to collect alerts.";
    list.appendChild(li);
    return;
  }
  for (const alert of demo.alerts.slice(-5).reverse()) {
    const li = document.createElement("li");
    const title = document.createElement("span");
    title.className = "ma-title";
    title.textContent = alert.title;
    const chip = document.createElement("span");
    chip.className = `chip ${alert.reason}`;
    chip.textContent = alert.reason === "custom" && alert.rule
      ? `${REASON_LABEL.custom} · ${alert.rule}`
      : REASON_LABEL[alert.reason];
    const meta = document.createElement("span");
    meta.className = "ma-meta";
    meta.textContent = humanBytes(alert.removed);
    li.append(title, chip, meta);
    list.appendChild(li);
  }
}

let overviewCache = null;
let recordIndexCache = null;
let datasetSpanCache = null;
let decisionMapSignature = "";
function invalidateOverview() {
  overviewCache = null;
  recordIndexCache = null;
  datasetSpanCache = null;
  decisionMapSignature = "";
}

function datasetSpan() {
  if (datasetSpanCache) return datasetSpanCache;
  let first = null;
  let last = null;
  for (const record of demo.records) {
    const time = new Date(record.timestamp).getTime();
    if (!Number.isFinite(time)) continue;
    if (first === null || time < first) first = time;
    if (last === null || time > last) last = time;
  }
  datasetSpanCache = first === null ? null : { first, last };
  return datasetSpanCache;
}

function overviewStats() {
  if (overviewCache) return overviewCache;
  const customRules = activeCustomRules();
  const agg = { total: demo.records.length, kept: 0, dropped: 0, bytes: 0 };
  for (const record of demo.records) {
    const decision = classify(record, RULES.threshold, customRules);
    if (decision.keep) {
      agg.kept += 1;
      agg.bytes += (toInt(record.oldlen) ?? 0) - (toInt(record.newlen) ?? 0);
    } else {
      agg.dropped += 1;
    }
  }
  overviewCache = agg;
  return agg;
}

function renderOverviewStats() {
  const agg = overviewStats();
  $('[data-stat="total"]').textContent = fmtInt(agg.total);
  $('[data-stat="kept"]').textContent = fmtInt(agg.kept);
  $('[data-stat="dropped"]').textContent = fmtInt(agg.dropped);
  $('[data-stat="bytes"]').textContent = humanBytes(agg.bytes);
}

function renderHeroTerminal() {
  const host = $("#hero-terminal");
  if (!host) return;
  host.replaceChildren();
  const windows = new Map();
  for (const record of demo.records) {
    const decision = classify(record);
    if (!decision.keep) continue;
    const start = windowStart(record.timestamp);
    if (!start) continue;
    const removed = (toInt(record.oldlen) ?? 0) - (toInt(record.newlen) ?? 0);
    const win = windows.get(start) || { start, alerts: 0, bytes: 0, pages: new Map() };
    win.alerts += 1;
    win.bytes += removed;
    const page = win.pages.get(record.title) || { edits: 0, bytes: 0 };
    page.edits += 1;
    page.bytes += removed;
    win.pages.set(record.title, page);
    windows.set(start, win);
  }
  const line = (parts) => {
    for (const [cls, text] of parts) {
      if (!text) continue;
      if (cls) {
        const span = document.createElement("span");
        span.className = cls;
        span.textContent = text;
        host.appendChild(span);
      } else {
        host.appendChild(document.createTextNode(text));
      }
    }
    host.appendChild(document.createTextNode("\n"));
  };
  const win = Array.from(windows.values()).sort((a, b) => b.bytes - a.bytes)[0];
  if (!win) {
    line([["t-dim", " Waiting for records -- the saved sample loads from the local files."]]);
    return;
  }
  line([["t-dim", ` WINDOW ${windowLabel(win.start)}`]]);
  line([["t-dim", `  #  ${"PAGE".padEnd(22)}EDITS  REMOVED`]]);
  const pages = Array.from(win.pages.entries()).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 3);
  pages.forEach(([title, data], index) => {
    const short = title.length > 22 ? `${title.slice(0, 21)}\u2026` : title;
    line([
      ["t-accent", String(index + 1).padStart(3)],
      [null, `  ${short.padEnd(22)}${String(data.edits).padStart(4)}  ${humanBytes(data.bytes).padStart(9)}`],
    ]);
  });
  line([["t-ok", "  window total:"], [null, ` ${win.alerts} alerts \u00b7 ${humanBytes(win.bytes)}`]]);
  line([["t-dim", " watermark passed \u2192 window printed"]]);
}

function viewVisible(id) {
  const view = document.getElementById(`view-${id}`);
  return Boolean(view && !view.hidden);
}

function renderAll({ live = false } = {}) {
  renderStats();
  if (!live || viewVisible("pipeline")) {
    renderChartAndWindows();
    renderPageLeaderboard();
    renderInsights();
    renderDecisionMap();
    renderPageTreemap();
  }
  if (!live || viewVisible("alerts")) renderAlerts();
  if (!live || viewVisible("records")) renderRecords();
  if (!live || viewVisible("overview")) {
    renderMiniAlerts();
    renderOverviewStats();
  }
}

let renderQueued = false;
let lastRenderAt = 0;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  const wait = Math.max(0, 120 - (Date.now() - lastRenderAt));
  const run = () => { renderQueued = false; lastRenderAt = Date.now(); renderAll({ live: true }); };
  if (wait > 0) setTimeout(run, wait);
  else run();
}

/* --------------------------------------------------------------------------
   Demo controls
   -------------------------------------------------------------------------- */
let wakeLockSentinel = null;

async function requestWakeLock() {
  if (!settings.wakeLock || wakeLockSentinel || !("wakeLock" in navigator)) return;
  try {
    wakeLockSentinel = await navigator.wakeLock.request("screen");
    wakeLockSentinel.addEventListener("release", () => { wakeLockSentinel = null; });
  } catch { wakeLockSentinel = null; }
}

function releaseWakeLock() {
  if (!wakeLockSentinel) return;
  const sentinel = wakeLockSentinel;
  wakeLockSentinel = null;
  sentinel.release().catch(() => {});
}

function updateDemoControls() {
  const toggle = $("#demo-toggle");
  toggle.innerHTML = demo.running
    ? '<svg class="icon"><use href="#i-pause"/></svg><span>Pause</span>'
    : '<svg class="icon"><use href="#i-play"/></svg><span>Start</span>';
  const pill = $("#live-pill");
  const label = $("#live-label");
  pill.classList.toggle("live", demo.running);
  pill.classList.toggle("done", !demo.running && demo.index >= demo.records.length && demo.records.length > 0);
  const liveLabel = live.mode === "wiki" ? "Live: Wikipedia" : live.mode === "kafka" ? "Live: Kafka" : "Streaming";
  label.textContent = demo.running ? liveLabel : demo.index >= demo.records.length && demo.index > 0 ? "Finished" : demo.index > 0 ? "Paused" : "Idle";
  $("#nav-live-dot").hidden = !demo.running;
}

function startDemo() {
  if (demo.running) return;
  requestWakeLock();
  if (live.mode !== "sample") {
    demo.running = true;
    if (live.mode === "wiki") {
      pollWiki();
      live.timer = setInterval(pollWiki, 10000);
    } else {
      connectKafka();
    }
    updateDemoControls();
    updateLiveSourceStatus();
    return;
  }
  if (demo.index >= demo.records.length) resetDemo();
  const speed = Number(settings.speed);
  if (speed === 0) { completeDemo(); return; }
  demo.running = true;
  clearInterval(demo.timer);
  demo.timer = setInterval(tick, speed || 600);
  updateDemoControls();
}

function pauseDemo() {
  const wasRunning = demo.running;
  demo.running = false;
  clearInterval(demo.timer);
  demo.timer = null;
  stopLive();
  releaseWakeLock();
  if (wasRunning) saveSession(true);
  updateDemoControls();
  updateLiveSourceStatus();
}

function toggleDemo() { demo.running ? pauseDemo() : startDemo(); }

function tick() {
  if (!demo.running) return;
  if (demo.index >= demo.records.length) {
    pauseDemo();
    finishDemo();
    return;
  }
  const record = demo.records[demo.index];
  demo.index += 1;
  const decision = addRecord(record);
  appendConsole(record, decision);
  saveSession();
  scheduleRender();
  if (decision.keep && settings.sound) playClick();
}

function stepDemo() {
  if (live.mode !== "sample") return;
  if (demo.index >= demo.records.length) return;
  const record = demo.records[demo.index];
  demo.index += 1;
  const decision = addRecord(record);
  appendConsole(record, decision);
  saveSession(true);
  renderAll();
  updateDemoControls();
}

function completeDemo() {
  if (live.mode !== "sample") return;
  if (!demo.records.length) return;
  if (demo.index >= demo.records.length) { finishDemo(); return; }
  pauseDemo();
  const started = performance.now();
  const limit = Math.max(1, Number(settings.consoleLimit) || 300);
  const ring = new Array(limit);
  let count = 0;
  while (demo.index < demo.records.length) {
    const record = demo.records[demo.index];
    demo.index += 1;
    const decision = addRecord(record);
    if (settings.showDropped || decision.keep) {
      ring[count % limit] = [record, decision];
      count += 1;
    }
  }
  consoleEl.replaceChildren();
  const fragment = document.createDocumentFragment();
  for (let i = Math.max(0, count - limit); i < count; i += 1) {
    const [record, decision] = ring[i % limit];
    fragment.appendChild(consoleLine(record, decision));
  }
  consoleEl.appendChild(fragment);
  const elapsed = performance.now() - started;
  if ($("#console-search")?.value.trim()) applyConsoleSearch();
  if (settings.autoScroll) consoleEl.scrollTop = consoleEl.scrollHeight;
  saveSession(true);
  renderAll();
  updateDemoControls();
  const line = document.createElement("p");
  line.className = "console-line dim";
  const rate = elapsed > 0 ? Math.round(demo.records.length / (elapsed / 1000)) : demo.records.length;
  line.textContent = `Run complete: ${demo.records.length} records in ${elapsed.toFixed(1)} ms (~${fmtInt(rate)} records/s).`;
  consoleEl.appendChild(line);
  trimConsole();
  if (settings.autoScroll) consoleEl.scrollTop = consoleEl.scrollHeight;
  finishDemo();
}

function resetDemo() {
  pauseDemo();
  clearSession();
  windowFilter = null;
  recordsPage = 0;
  throughput.samples = [];
  throughput.lastSeen = 0;
  throughput.lastTime = 0;
  const consoleSearch = $("#console-search");
  if (consoleSearch) consoleSearch.value = "";
  demo.index = 0;
  demo.seen = 0;
  demo.kept = 0;
  demo.dropped = 0;
  demo.bytes = 0;
  demo.alerts = [];
  demo.reasons = { "big-deletion": 0, "page-blanked": 0, "mass-removal": 0, "custom": 0 };
  demo.windows = new Map();
  demo.editors = new Set();
  demo.histogram = new Array(6).fill(0);
  demo.negatives = 0;
  demo.last = null;
  demo.maxEvent = 0;
  heatmapSignature = "";
  invalidateOverview();
  consoleEl.replaceChildren();
  const welcome = document.createElement("p");
  welcome.className = "console-line dim";
  welcome.textContent = live.mode === "sample"
    ? "Pipeline reset. Press Start to stream the saved records."
    : `Pipeline reset. Press Start to stream from ${live.mode === "wiki" ? "the live Wikipedia API" : "the local Kafka pipeline"}.`;
  consoleEl.appendChild(welcome);
  applyConsoleSearch();
  renderAll();
  updateDemoControls();
}

function finishDemo() {
  toast("Demo finished: all fallback records processed");
  if (settings.digest) {
    storageSet(DIGEST_KEY, {
      at: new Date().toISOString(),
      seen: demo.seen,
      kept: demo.kept,
      dropped: demo.dropped,
      bytes: demo.bytes,
      windows: demo.windows.size,
    });
    renderDigest();
    toast(`Summary: ${demo.kept} kept, ${demo.dropped} dropped, ${humanBytes(demo.bytes)} removed`);
  }
  if (settings.notifications && "Notification" in window && Notification.permission === "granted") {
    new Notification("Wiki Deletions pipeline", {
      body: `${demo.kept} alerts kept, ${demo.dropped} records dropped.`,
    });
  }
}

function renderDigest() {
  const node = $("#digest-last");
  if (!node) return;
  const digest = storageGet(DIGEST_KEY, null);
  if (!digest) { node.textContent = "no run saved yet"; return; }
  const when = new Date(digest.at);
  const time = Number.isNaN(when.getTime())
    ? ""
    : when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  node.textContent = `Last run ${time}: ${fmtInt(digest.kept || 0)} kept, ${fmtInt(digest.dropped || 0)} dropped, ${humanBytes(digest.bytes || 0)}.`;
}

/* --------------------------------------------------------------------------
   Live sources -- real data instead of the saved sample
   -------------------------------------------------------------------------- */
const WIKI_API = "https://en.wikipedia.org/w/api.php";
function bridgeUrl() {
  return String(settings.bridgeUrl || "http://localhost:8765").trim().replace(/\/+$/, "") || "http://localhost:8765";
}

const live = {
  mode: "sample", // sample | wiki | kafka
  timer: null,
  events: null,
  seen: new Set(),
  since: null,
  busy: false,
  connected: false,
  received: 0,
  errors: 0,
  maxRemoved: 0,
  editors: new Map(),
};

function liveEditorKey(handle) {
  // Per-session pseudonyms: the handle is never kept or printed.
  const key = String(handle || "anonymous");
  if (!live.editors.has(key)) live.editors.set(key, `editor-${live.editors.size + 1}`);
  return live.editors.get(key);
}

function updateLiveSourceStatus() {
  const el = $("#live-source-status");
  if (!el) return;
  const received = fmtInt(live.received);
  if (live.mode === "sample") {
    el.textContent = `Saved sample -- ${fmtInt(demo.records.length)} real records replayed offline.`;
  } else if (live.mode === "wiki") {
    el.textContent = demo.running
      ? (live.connected
        ? `Live Wikipedia API -- ${received} new records, largest removal ${humanBytes(live.maxRemoved)} (threshold ${fmtInt(settings.threshold)} B).`
        : `Live Wikipedia API -- connecting...${live.errors ? ` (${live.errors} retries)` : ""}`)
      : "Live Wikipedia API -- press Start to stream real recent changes.";
  } else {
    el.textContent = demo.running
      ? (live.connected
        ? `Local pipeline -- ${received} Kafka alerts received from ${bridgeUrl()}.`
        : `Local pipeline -- waiting for the bridge at ${bridgeUrl()} (run: ./run.sh bridge).`)
      : "Local pipeline -- press Start to read the Kafka topic through the bridge.";
  }
  for (const [id, mode] of [["source-live-wiki", "wiki"], ["source-kafka", "kafka"], ["source-sample", "sample"]]) {
    const button = $(`#${id}`);
    if (button) button.classList.toggle("primary", live.mode === mode);
  }
}

function ingestLive(raw) {
  const record = {
    title: String(raw.title || "").trim(),
    oldlen: toInt(raw.oldlen),
    newlen: toInt(raw.newlen),
    timestamp: String(raw.timestamp || raw.eventtime || new Date().toISOString()),
    user: liveEditorKey(raw.user || raw.user_key),
  };
  if (!record.title || record.oldlen === null || record.newlen === null) return;
  const removed = record.oldlen - record.newlen;
  if (removed > live.maxRemoved) live.maxRemoved = removed;
  const decision = addRecord(record);
  appendConsole(record, decision);
  live.received += 1;
  if (decision.keep && settings.sound) playClick();
  saveSession();
  scheduleRender();
  updateLiveSourceStatus();
}

async function pollWiki() {
  if (live.mode !== "wiki" || live.busy) return;
  live.busy = true;
  let more = false;
  try {
    const params = new URLSearchParams({
      action: "query",
      list: "recentchanges",
      rcprop: "title|ids|sizes|timestamp|user",
      rclimit: "100",
      rcnamespace: "0",
      format: "json",
      origin: "*",
    });
    if (live.since) {
      // Direction "newer" pages forward from the last timestamp, so a busy
      // wiki never leaves a gap (the default direction would walk backwards).
      params.set("rcstart", live.since);
      params.set("rcdir", "newer");
    }
    const response = await fetch(`${WIKI_API}?${params}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const list = payload?.query?.recentchanges || [];
    // The first response is newest-first; forward pages are already oldest-first.
    const records = live.since ? list : list.slice().reverse();
    for (const record of records) {
      if (record.rcid !== undefined) {
        if (live.seen.has(record.rcid)) continue;
        live.seen.add(record.rcid);
      }
      if (record.timestamp) live.since = record.timestamp;
      ingestLive(record);
    }
    if (live.seen.size > 20000) live.seen.clear();
    more = list.length >= 100;
    live.connected = true;
    live.errors = 0;
  } catch (error) {
    live.connected = false;
    live.errors += 1;
  } finally {
    live.busy = false;
    updateLiveSourceStatus();
    // A full page means there may be more waiting: catch up immediately.
    if (more && demo.running && live.mode === "wiki") setTimeout(pollWiki, 0);
  }
}

function connectKafka() {
  if (live.events) return;
  try {
    live.events = new EventSource(`${bridgeUrl()}/events`);
  } catch {
    live.errors += 1;
    updateLiveSourceStatus();
    return;
  }
  live.events.onopen = () => { live.connected = true; live.errors = 0; updateLiveSourceStatus(); };
  live.events.onmessage = (event) => {
    try { ingestLive(JSON.parse(event.data)); } catch { /* one bad message must not stop the stream */ }
  };
  live.events.onerror = () => {
    live.connected = false;
    live.errors += 1;
    updateLiveSourceStatus();
  };
  updateLiveSourceStatus();
}

function stopLive() {
  clearInterval(live.timer);
  live.timer = null;
  if (live.events) { live.events.close(); live.events = null; }
  live.connected = false;
}

function setLiveMode(mode) {
  if (live.mode === mode && demo.running) return;
  pauseDemo();
  live.mode = mode;
  live.seen.clear();
  live.since = null;
  live.received = 0;
  live.errors = 0;
  live.maxRemoved = 0;
  live.editors.clear();
  if (mode === "sample") {
    setRecordSource(bundledRecords.slice(), "the bundled sample");
    toast("Saved sample restored");
  } else {
    dataSourceName = mode === "wiki" ? "Live Wikipedia API" : "Local Kafka pipeline";
    resetDemo();
    startDemo();
    toast(mode === "wiki" ? "Live Wikipedia source on" : "Local pipeline source on");
  }
  updateLiveSourceStatus();
}

let audioCtx = null;
function playClick() {
  const volume = Math.max(0, Math.min(100, Number(settings.soundVolume) || 0)) / 100;
  if (!volume) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.03 * volume, audioCtx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.08);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.09);
  } catch { /* audio is a nice-to-have */ }
}

/* --------------------------------------------------------------------------
   Session memory -- rebuild progress by replaying records silently
   -------------------------------------------------------------------------- */
let sessionSavedAt = 0;

function sessionSignature() {
  return JSON.stringify({
    threshold: Number(settings.threshold),
    windowMinutes: Number(settings.windowMinutes),
    customRules: activeCustomRules().map((rule) => [rule.type, Number(rule.value) || 0, Number(rule.value2) || 0, rule.name]),
  });
}

function saveSession(force = false) {
  if (!settings.remember) return;
  const now = Date.now();
  if (!force && now - sessionSavedAt < 500) return;
  sessionSavedAt = now;
  storageSet(SESSION_KEY, { index: demo.index, threshold: settings.threshold, signature: sessionSignature() });
}

function restoreSession() {
  if (!settings.remember) return;
  const saved = storageGet(SESSION_KEY, null);
  if (!saved || !Number.isInteger(saved.index) || saved.index <= 0) return;
  if (saved.signature && saved.signature !== sessionSignature()) return;
  if (!saved.signature && Number(saved.threshold) !== Number(settings.threshold)) return;
  const limit = Math.min(saved.index, demo.records.length);
  for (let i = 0; i < limit; i += 1) addRecord(demo.records[i]);
  demo.index = limit;
  const line = document.createElement("p");
  line.className = "console-line dim";
  line.textContent = `Resumed the previous session at record ${limit} of ${demo.records.length}.`;
  consoleEl.appendChild(line);
}

function clearSession() { storageRemove(SESSION_KEY); }

/* --------------------------------------------------------------------------
   Record source -- bundled sample or an imported file (memory only)
   -------------------------------------------------------------------------- */
const bundledRecords = demo.records.slice();
let dataSourceName = "the bundled sample";
let dataSourceMeta = typeof window !== "undefined" ? (window.DEMO_META || null) : null;

function sanitizeRecords(list) {
  // Keep only what the pipeline needs, and replace handles with per-run keys.
  const editorKeys = new Map();
  const key = (user) => {
    const handle = String(user || "anonymous");
    if (!editorKeys.has(handle)) editorKeys.set(handle, `editor-${editorKeys.size + 1}`);
    return editorKeys.get(handle);
  };
  const clean = [];
  for (const record of list) {
    if (!record || typeof record !== "object") continue;
    const title = String(record.title || "").trim();
    const oldlen = toInt(record.oldlen);
    const newlen = toInt(record.newlen);
    if (!title || oldlen === null || newlen === null || !record.timestamp) continue;
    clean.push({ title, oldlen, newlen, timestamp: String(record.timestamp), user: key(record.user) });
    if (clean.length >= 50000) break;
  }
  return clean;
}

function setRecordSource(records, name, meta = null) {
  live.mode = "sample";
  demo.records = records;
  dataSourceName = name;
  dataSourceMeta = meta;
  invalidateOverview();
  resetDemo();
  syncControls();
  renderAll();
  updateDemoControls();
  renderProvenance();
  renderHeroTerminal();
  updateLiveSourceStatus();
}

function renderProvenance() {
  const source = $("#provenance-source");
  if (!source) return;
  const badge = $("#provenance-badge");
  const meta = dataSourceMeta;
  if (meta) {
    badge.textContent = "verified saved data";
    badge.className = "chip keep";
    source.textContent = meta.source || "MediaWiki recent-changes API";
    $("#provenance-saved").textContent = meta.saved || "-";
    $("#provenance-records").textContent = fmtInt(meta.records ?? demo.records.length);
    $("#provenance-alerts").textContent = fmtInt(meta.alerts ?? demo.alerts.length);
    $("#provenance-anon").textContent = meta.anonymised || "yes";
    const sha = $("#provenance-sha");
    sha.textContent = meta.sha256 ? `${meta.sha256.slice(0, 16)}\u2026` : "-";
    sha.title = meta.sha256 || "";
  } else {
    badge.textContent = "imported by you";
    badge.className = "chip page-blanked";
    source.textContent = dataSourceName;
    $("#provenance-saved").textContent = new Date().toISOString().slice(0, 10);
    $("#provenance-records").textContent = fmtInt(demo.records.length);
    $("#provenance-alerts").textContent = fmtInt(demo.alerts.length);
    $("#provenance-anon").textContent = "editor handles replaced with per-run keys";
    const sha = $("#provenance-sha");
    sha.textContent = "not available for imports";
    sha.title = "";
  }
}

function importRecords(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      const list = Array.isArray(data) ? data
        : Array.isArray(data?.query?.recentchanges) ? data.query.recentchanges
          : Array.isArray(data?.records) ? data.records
            : null;
      if (!list) throw new Error("shape");
      const records = sanitizeRecords(list);
      if (!records.length) throw new Error("empty");
      setRecordSource(records, file.name);
      toast(`Imported ${fmtInt(records.length)} records from ${file.name}`);
    } catch {
      toast("That file is not a MediaWiki records JSON");
    }
  };
  reader.readAsText(file);
}

/* --------------------------------------------------------------------------
   Speed dropdown (a styled listbox -- a native select popup cannot be styled)
   -------------------------------------------------------------------------- */
function speedLabel(value) {
  const option = $$("#speed-list .dropdown-option")
    .find((entry) => Number(entry.dataset.value) === Number(value));
  return option ? option.querySelector("span").textContent : "Normal";
}

function renderSpeed() {
  $("#speed-value").textContent = speedLabel(settings.speed);
  for (const option of $$("#speed-list .dropdown-option")) {
    option.setAttribute("aria-selected", String(Number(option.dataset.value) === Number(settings.speed)));
  }
  const fallback = $("#default-speed");
  if (fallback) fallback.value = String(settings.speed);
}

function setSpeed(value) {
  settings.speed = Number(value);
  saveSettings();
  renderSpeed();
  if (demo.running) {
    clearInterval(demo.timer);
    demo.timer = setInterval(tick, Number(settings.speed) || 600);
  }
}

function openSpeedMenu() {
  $("#speed-list").hidden = false;
  $("#speed-trigger").setAttribute("aria-expanded", "true");
  const selected = $('#speed-list .dropdown-option[aria-selected="true"]') || $("#speed-list .dropdown-option");
  if (selected) selected.focus();
}

function closeSpeedMenu() {
  $("#speed-list").hidden = true;
  $("#speed-trigger").setAttribute("aria-expanded", "false");
}

function toggleSpeedMenu() {
  if ($("#speed-list").hidden) openSpeedMenu();
  else closeSpeedMenu();
}

/* --------------------------------------------------------------------------
   Views + drawer
   -------------------------------------------------------------------------- */
const VIEWS = ["overview", "pipeline", "alerts", "records", "builder", "features", "account", "docs"];
const VIEW_LABEL = { overview: "Overview", pipeline: "Live pipeline", alerts: "Alerts", records: "Data explorer", builder: "Rules builder", features: "Features", account: "Account", docs: "Docs" };

function showView(id, { push = true } = {}) {
  if (!VIEWS.includes(id)) id = "overview";
  for (const view of $$(".view")) {
    const active = view.id === `view-${id}`;
    view.hidden = !active;
    view.classList.toggle("active", active);
  }
  for (const link of $$(".nav-link")) {
    const active = link.dataset.view === id;
    link.classList.toggle("active", active);
    if (link.dataset.view) {
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }
  for (const link of $$(".bottom-link")) link.classList.toggle("active", link.dataset.view === id);
  $("#crumb-current").textContent = VIEW_LABEL[id];
  document.title = `${VIEW_LABEL[id]} · Wiki Deletions Control Room`;
  if (push) history.replaceState(null, "", `#${id}`);
  closeDrawer();
  window.scrollTo({ top: 0, behavior: "instant" });
  if (id === "builder") renderBuilder();
  if (id === "account") renderDiagnostics();
  if (id === "alerts") renderAlerts();
  if (id === "records") renderRecords();
  if (id === "overview") { renderMiniAlerts(); renderOverviewStats(); }
  if (id === "pipeline") { renderChartAndWindows(); renderPageLeaderboard(); renderInsights(); renderDecisionMap(); renderPageTreemap(); }
  if (id === "pipeline" && settings.autoStart && !demo.running && demo.index === 0) startDemo();
}

function openDrawer() {
  $("#sidebar").classList.add("open");
  $("#overlay").hidden = false;
  document.body.classList.add("drawer-open");
  $("#menu-btn").setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => {
    const first = $("#sidebar .nav-link[data-view]") || $("#drawer-close");
    if (first) first.focus({ preventScroll: true });
  });
}

function closeDrawer() {
  const sidebar = $("#sidebar");
  const wasOpen = sidebar.classList.contains("open");
  sidebar.classList.remove("open", "dragging");
  sidebar.style.removeProperty("transform");
  $("#overlay").hidden = true;
  document.body.classList.remove("drawer-open");
  $("#menu-btn").setAttribute("aria-expanded", "false");
  if (wasOpen && sidebar.contains(document.activeElement)) {
    $("#menu-btn").focus({ preventScroll: true });
  }
}

/* --------------------------------------------------------------------------
   Theme
   -------------------------------------------------------------------------- */
function applyThemeChange(mutate, { save = true } = {}) {
  const root = document.documentElement;
  const instant = !settings.themeTransition;
  if (instant) root.classList.add("theme-switching");
  mutate();
  if (save) saveSettings();
  applySettings();
  syncControls();
  if (instant) {
    // Two frames: one to paint the new palette, one to re-enable transitions.
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
  }
}

function toggleTheme() {
  applyThemeChange(() => { settings.theme = resolvedTheme() === "dark" ? "light" : "dark"; });
}

function setTheme(theme) {
  applyThemeChange(() => { settings.theme = theme; });
}

/* --------------------------------------------------------------------------
   Sync every control with the saved settings
   -------------------------------------------------------------------------- */
function syncControls() {
  for (const seg of $$("#theme-seg .seg")) seg.classList.toggle("active", seg.dataset.themeChoice === settings.theme);
  for (const sw of $$("#accent-swatches .swatch")) sw.classList.toggle("active", sw.dataset.accent === settings.accent);
  $("#accent-custom").value = settings.accentCustom;
  for (const seg of $$("#density-seg .seg")) seg.classList.toggle("active", seg.dataset.density === settings.density);
  for (const seg of $$("#width-seg .seg")) seg.classList.toggle("active", seg.dataset.width === settings.width);
  for (const seg of $$("#corners-seg .seg")) seg.classList.toggle("active", seg.dataset.corners === settings.corners);
  for (const seg of $$("#font-seg .seg")) seg.classList.toggle("active", seg.dataset.font === settings.font);
  $("#font-scale").value = settings.fontScale;
  $("#font-scale-label").textContent = settings.fontScale;
  $("#motion-toggle").checked = settings.motion;
  $("#transparency-toggle").checked = settings.transparency;
  $("#silent-toggle").checked = settings.silentReload;
  $("#notify-toggle").checked = settings.notifications;
  $("#sound-toggle").checked = settings.sound;
  $("#sound-volume").value = settings.soundVolume;
  $("#sound-volume-label").textContent = settings.soundVolume;
  $("#digest-toggle").checked = settings.digest;
  $("#default-view").value = settings.defaultView;
  $("#autostart-toggle").checked = settings.autoStart;
  $("#default-speed").value = String(settings.speed);
  renderSpeed();
  $("#console-limit").value = String(settings.consoleLimit);
  $("#autoscroll-toggle").checked = settings.autoScroll;
  $("#clock-toggle").checked = settings.clock24;
  $("#remember-toggle").checked = settings.remember;
  $("#confirm-toggle").checked = settings.confirmActions;
  $("#threshold-range").value = String(settings.threshold);
  for (const seg of $$("#window-seg .seg")) seg.classList.toggle("active", Number(seg.dataset.window) === RULES.windowMinutes);
  $("#threshold-label").textContent = fmtInt(settings.threshold);
  $("#alert-dir use").setAttribute("href", alertDir === "desc" ? "#i-arrow-down" : "#i-arrow-up");
  updateRuleLabels();
  updatePlayground();
  $("#profile-name").value = settings.displayName;
  $("#profile-role").value = settings.role;
  const initials = (settings.displayName || "?")
    .split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "?";
  $("#profile-avatar").textContent = initials;
  $("#avatar-btn").textContent = initials;
  for (const seg of $$("#contrast-seg .seg")) seg.classList.toggle("active", seg.dataset.contrast === settings.contrast);
  for (const seg of $$("#sidebar-seg .seg")) {
    seg.classList.toggle("active", seg.dataset.sidebar === (settings.sidebarCollapsed ? "collapsed" : "expanded"));
  }
  for (const seg of $$("#sidebar-side-seg .seg")) {
    seg.classList.toggle("active", seg.dataset.sidebarSide === settings.sidebarSide);
  }
  $("#theme-transition-toggle").checked = settings.themeTransition;
  $("#bottomnav-toggle").checked = settings.bottomNav;
  $("#toast-toggle").checked = settings.toasts;
  $("#wakelock-toggle").checked = settings.wakeLock;
  $("#showdropped-toggle").checked = settings.showDropped;
  const bridgeField = $("#bridge-url");
  if (bridgeField) bridgeField.value = settings.bridgeUrl;
  const sourceCount = $("#data-source-count");
  if (sourceCount) sourceCount.textContent = fmtInt(demo.records.length);
  const sourceName = $("#data-source-name");
  if (sourceName) sourceName.textContent = dataSourceName;
  const explorerSize = $("#records-page-size");
  if (explorerSize) explorerSize.value = String(settings.recordsPageSize);
  const alertsSize = $("#alert-page-size");
  if (alertsSize) alertsSize.value = String(settings.alertPageSize);
  const sidebarTheme = $("#sidebar-theme");
  if (sidebarTheme) {
    const dark = resolvedTheme() === "dark";
    sidebarTheme.querySelector("use").setAttribute("href", dark ? "#i-moon" : "#i-sun");
    sidebarTheme.querySelector("span").textContent = dark ? "Dark theme" : "Light theme";
    sidebarTheme.title = "Switch theme (T)";
  }
  const updateVersion = $("#update-version");
  if (updateVersion) updateVersion.textContent = APP_VERSION;
  renderBuilder();
}

/* --------------------------------------------------------------------------
   Threshold + rules playground
   -------------------------------------------------------------------------- */
function applyThreshold() {
  const value = Number(settings.threshold);
  RULES.threshold = Number.isFinite(value) && value > 0 ? value : 5000;
}

function updateRuleLabels() {
  $("#rule-threshold-code").textContent = `delta \u2264 -${fmtInt(RULES.threshold)} B`;
}

function updatePlayground() {
  const oldlen = toInt($("#pg-oldlen").value);
  const newlen = toInt($("#pg-newlen").value);
  const verdict = $("#pg-verdict");
  const detail = $("#pg-detail");
  if (oldlen === null || newlen === null || oldlen < 0 || newlen < 0) {
    verdict.className = "chip";
    verdict.textContent = "enter sizes";
    detail.textContent = "";
    renderSensitivity();
    return;
  }
  const decision = classify({ oldlen, newlen });
  const delta = newlen - oldlen;
  const pct = oldlen > 0 && delta < 0 ? Math.round((-delta / oldlen) * 1000) / 10 : 0;
  verdict.className = `chip ${decision.keep ? decision.reason : ""}`;
  verdict.textContent = decision.keep ? `keep \u00b7 ${REASON_LABEL[decision.reason]}` : "drop";
  detail.textContent = `delta = ${delta >= 0 ? "+" : ""}${fmtInt(delta)} B \u00b7 ` +
    (delta < 0 ? `${pct}% removed` : "no text removed");
  renderSensitivity();
}

let keptCountCache = { records: null, rules: null, values: new Map() };

function keptCount(threshold) {
  const rulesKey = activeCustomRules()
    .map((rule) => `${rule.id}:${rule.type}:${rule.value}:${rule.enabled !== false}`)
    .join("|");
  if (keptCountCache.records !== demo.records || keptCountCache.rules !== rulesKey) {
    keptCountCache = { records: demo.records, rules: rulesKey, values: new Map() };
  }
  if (!keptCountCache.values.has(threshold)) {
    let kept = 0;
    for (const record of demo.records) if (classify(record, threshold).keep) kept += 1;
    keptCountCache.values.set(threshold, kept);
  }
  return keptCountCache.values.get(threshold);
}

function renderSensitivity() {
  const host = $("#pg-sensitivity");
  if (!host) return;
  host.replaceChildren();
  const total = demo.records.length || 1;
  for (const threshold of [1000, 2500, 5000, 10000, 20000]) {
    const kept = keptCount(threshold);
    const row = document.createElement("div");
    row.className = `sens-row${threshold === RULES.threshold ? " current" : ""}`;
    const label = document.createElement("span");
    label.className = "sens-label";
    label.textContent = `${fmtInt(threshold)} B`;
    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.width = `${Math.max(2, Math.round((kept / total) * 100))}%`;
    track.appendChild(fill);
    const value = document.createElement("span");
    value.className = "sens-value";
    value.textContent = `${kept} kept`;
    row.append(label, track, value);
    host.appendChild(row);
  }
}

/* --------------------------------------------------------------------------
   Rules builder -- presets, custom rules, test bench
   -------------------------------------------------------------------------- */
function setThreshold(value) {
  const next = Number(value);
  if (!Number.isFinite(next) || next <= 0) return;
  settings.threshold = next;
  applyThreshold();
  applyWindowSize();
  invalidateOverview();
  saveSettings();
  syncControls();
  resetDemo();
  toast(`Alert threshold set to ${fmtInt(settings.threshold)} B`);
}

function applyWindowSize() {
  const value = Number(settings.windowMinutes);
  RULES.windowMinutes = [1, 5, 15].includes(value) ? value : 5;
  const chip = $("#window-chip");
  if (chip) chip.textContent = `${RULES.windowMinutes}-minute tumbling \u00b7 watermark 10 min`;
}

function setWindowSize(value) {
  const next = Number(value);
  if (![1, 5, 15].includes(next)) return;
  settings.windowMinutes = next;
  applyWindowSize();
  invalidateOverview();
  saveSettings();
  syncControls();
  resetDemo();
  toast(`Aggregation window set to ${next} minute${next === 1 ? "" : "s"}`);
}

function ruleCondition(rule) {
  if (rule.type === "blank") return "newlen = 0";
  if (rule.type === "max-newlen") return `newlen \u2264 ${fmtInt(Number(rule.value) || 0)} B`;
  if (rule.type === "min-percent-bytes") {
    return `removed \u2265 ${Number(rule.value) || 0}% & \u2265 ${fmtInt(Number(rule.value2) || 0)} B`;
  }
  if (rule.type === "min-bytes") return `removed \u2265 ${fmtInt(Number(rule.value) || 0)} B`;
  return `removed \u2265 ${Number(rule.value) || 0}%`;
}

function newRuleId() {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/* Per-rule effectiveness over the saved sample (cached until rules change). */
let ruleHitCache = { records: null, key: "", value: new Map() };

function ruleHitStats() {
  const custom = activeCustomRules();
  const key = `${RULES.threshold}|${custom.map((rule) => `${rule.id}:${rule.type}:${rule.value}:${rule.value2 || 0}`).join("|")}`;
  if (ruleHitCache.records === demo.records && ruleHitCache.key === key) return ruleHitCache.value;
  const stats = new Map(custom.map((rule) => [rule.id, { first: 0, total: 0 }]));
  if (custom.length) {
    for (const record of demo.records) {
      const decision = classify(record, RULES.threshold, custom);
      for (const rule of custom) {
        if (!ruleMatches(record, rule)) continue;
        const entry = stats.get(rule.id);
        entry.total += 1;
        if (decision.keep && decision.reason === "custom" && decision.rule === rule.name) entry.first += 1;
      }
    }
  }
  ruleHitCache = { records: demo.records, key, value: stats };
  return stats;
}

/* Rule profiles: named snapshots of the threshold and every custom rule. */
function captureRuleSet() {
  return {
    threshold: RULES.threshold,
    customRules: (settings.customRules || []).map((rule) => ({ ...rule })),
  };
}

function saveRuleProfile() {
  const input = $("#rule-profile-name");
  const name = input.value.trim();
  if (!name) { toast("Name the profile first"); input.focus(); return; }
  const profiles = settings.ruleProfiles || [];
  if (profiles.some((profile) => profile.name.toLowerCase() === name.toLowerCase())) {
    toast("A profile with that name already exists");
    return;
  }
  settings.ruleProfiles = [...profiles, { id: newRuleId(), name, at: new Date().toISOString(), ...captureRuleSet() }];
  saveSettings();
  input.value = "";
  renderRuleProfiles();
  toast(`Profile "${name}" saved`);
}

function loadRuleProfile(id) {
  const profile = (settings.ruleProfiles || []).find((entry) => entry.id === id);
  if (!profile) return;
  settings.threshold = Number(profile.threshold) || 5000;
  settings.customRules = Array.isArray(profile.customRules)
    ? profile.customRules.map((rule) => ({ ...rule }))
    : [];
  applyThreshold();
  saveSettings();
  syncControls();
  resetDemo();
  toast(`Profile "${profile.name}" loaded`);
}

function deleteRuleProfile(id) {
  const profile = (settings.ruleProfiles || []).find((entry) => entry.id === id);
  settings.ruleProfiles = (settings.ruleProfiles || []).filter((entry) => entry.id !== id);
  saveSettings();
  renderRuleProfiles();
  if (profile) toast(`Profile "${profile.name}" deleted`);
}

function renderRuleProfiles() {
  const host = $("#rule-profile-list");
  if (!host) return;
  host.replaceChildren();
  const profiles = settings.ruleProfiles || [];
  const count = $("#rule-profile-count");
  if (count) count.textContent = `${profiles.length} saved`;
  if (!profiles.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No profiles yet -- tune the rules, then save them here.";
    host.appendChild(p);
    return;
  }
  const current = captureRuleSet();
  for (const profile of profiles) {
    const row = document.createElement("div");
    const isCurrent = Number(profile.threshold) === current.threshold
      && JSON.stringify(profile.customRules || []) === JSON.stringify(current.customRules);
    row.className = `rule-profile${isCurrent ? " active" : ""}`;
    const body = document.createElement("div");
    body.className = "rp-body";
    const strong = document.createElement("strong");
    strong.textContent = profile.name;
    const small = document.createElement("small");
    const customCount = Array.isArray(profile.customRules) ? profile.customRules.length : 0;
    small.textContent = `${fmtInt(Number(profile.threshold) || 5000)} B \u00b7 ${customCount} custom rule${customCount === 1 ? "" : "s"}${isCurrent ? " \u00b7 active" : ""}`;
    body.append(strong, small);
    const load = document.createElement("button");
    load.type = "button";
    load.className = "icon-btn";
    load.title = "Load this profile";
    load.setAttribute("aria-label", `Load profile ${profile.name}`);
    load.innerHTML = '<svg class="icon"><use href="#i-check"/></svg>';
    load.addEventListener("click", () => loadRuleProfile(profile.id));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-btn";
    del.title = "Delete this profile";
    del.setAttribute("aria-label", `Delete profile ${profile.name}`);
    del.innerHTML = '<svg class="icon"><use href="#i-trash"/></svg>';
    del.addEventListener("click", () => deleteRuleProfile(profile.id));
    row.append(body, load, del);
    host.appendChild(row);
  }
}

function duplicateCustomRule(id) {
  const rules = settings.customRules || [];
  const source = rules.find((rule) => rule.id === id);
  if (!source) return;
  let name = `${source.name} copy`;
  let suffix = 2;
  while (rules.some((rule) => rule.name.toLowerCase() === name.toLowerCase())) {
    name = `${source.name} copy ${suffix}`;
    suffix += 1;
  }
  const index = rules.findIndex((rule) => rule.id === id);
  const copy = { ...source, id: newRuleId(), name };
  settings.customRules = [...rules.slice(0, index + 1), copy, ...rules.slice(index + 1)];
  saveSettings();
  syncControls();
  resetDemo();
  toast(`Rule duplicated as "${name}"`);
}

function moveCustomRule(id, direction) {
  const rules = [...(settings.customRules || [])];
  const index = rules.findIndex((rule) => rule.id === id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= rules.length) return;
  [rules[index], rules[next]] = [rules[next], rules[index]];
  settings.customRules = rules;
  saveSettings();
  syncControls();
  resetDemo();
}

function exportRules() {
  download("wiki-deletions-rules.json", JSON.stringify({
    app: "Wiki Deletions Control Room",
    version: APP_VERSION,
    exported_at: new Date().toISOString(),
    ...captureRuleSet(),
  }, null, 2));
  toast("Rules exported");
}

function importRules(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      const source = data && typeof data === "object" ? data : {};
      const threshold = Number(source.threshold);
      const incoming = Array.isArray(source.customRules) ? source.customRules : null;
      if (incoming === null && !Number.isFinite(threshold)) throw new Error("shape");
      if (Number.isFinite(threshold) && threshold > 0) settings.threshold = Math.min(20000, Math.max(1000, Math.round(threshold)));
      if (incoming) {
        const types = new Set(["blank", "max-newlen", "min-percent", "min-bytes", "min-percent-bytes"]);
        const used = new Set();
        settings.customRules = incoming
          .filter((rule) => rule && typeof rule.name === "string")
          .map((rule) => {
            const base = rule.name.trim().slice(0, 28) || "imported rule";
            let name = base;
            let suffix = 2;
            while (used.has(name.toLowerCase())) { name = `${base} ${suffix}`; suffix += 1; }
            used.add(name.toLowerCase());
            return {
              id: newRuleId(),
              name,
              type: types.has(rule.type) ? rule.type : "min-bytes",
              value: Number(rule.value) || 0,
              value2: Number(rule.value2) || 0,
              enabled: rule.enabled !== false,
            };
          });
      }
      applyThreshold();
      saveSettings();
      syncControls();
      resetDemo();
      toast("Rules imported");
    } catch {
      toast("That file is not a rules export");
    }
  };
  reader.readAsText(file);
}

function benchFromRecord(record) {
  const oldlen = toInt(record?.oldlen);
  const newlen = toInt(record?.newlen);
  if (oldlen === null || newlen === null) {
    toast("No record to test yet -- run the pipeline first");
    return;
  }
  $("#bench-oldlen").value = String(oldlen);
  $("#bench-newlen").value = String(newlen);
  renderBench();
}

function benchRandomRecord() {
  if (!demo.records.length) { benchFromRecord(null); return; }
  benchFromRecord(demo.records[Math.floor(Math.random() * demo.records.length)]);
}

function renderBuilder() {
  const thresholdLabel = $("#builder-threshold-label");
  if (!thresholdLabel) return;
  thresholdLabel.textContent = `${fmtInt(RULES.threshold)} B`;
  for (const preset of $$("#builder-presets .preset")) {
    const value = Number(preset.dataset.preset);
    preset.classList.toggle("active", value === RULES.threshold);
    const count = $(`[data-preset-count="${value}"]`, preset);
    if (count) {
      const kept = keptCount(value);
      count.textContent = `${kept} kept`;
    }
  }
  $("#builder-rule-count").textContent = `${3 + activeCustomRules().length} rules`;
  renderCustomRules();
  renderRuleProfiles();
  renderBench();
}

function renderCustomRules() {
  const host = $("#custom-rule-list");
  if (!host) return;
  host.replaceChildren();
  const rules = settings.customRules || [];
  $("#custom-rule-count").textContent = `${rules.length} custom`;
  if (!rules.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No custom rules yet -- add one above.";
    host.appendChild(p);
    return;
  }
  for (const rule of rules) {
    const row = document.createElement("div");
    row.className = `custom-rule${rule.enabled === false ? " off" : ""}`;
    const body = document.createElement("div");
    body.className = "cr-body";
    const strong = document.createElement("strong");
    strong.textContent = rule.name;
    const small = document.createElement("small");
    small.textContent = ruleCondition(rule);
    body.append(strong, small);
    const stats = viewVisible("builder") ? ruleHitStats().get(rule.id) : null;
    if (stats) {
      const statLine = document.createElement("small");
      statLine.className = "cr-stats";
      const shadowed = stats.total > 0 && stats.first === 0;
      statLine.innerHTML = shadowed
        ? `first-match 0 \u00b7 matches ${fmtInt(stats.total)} \u00b7 <span class="shadowed">never reached -- an earlier rule always wins</span>`
        : `first-match ${fmtInt(stats.first)} \u00b7 matches ${fmtInt(stats.total)}`;
      body.appendChild(statLine);
    }
    const toggle = document.createElement("label");
    toggle.className = "switch";
    toggle.title = rule.enabled === false ? "Enable rule" : "Disable rule";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = rule.enabled !== false;
    checkbox.addEventListener("change", () => toggleCustomRule(rule.id, checkbox.checked));
    const track = document.createElement("span");
    track.className = "track";
    toggle.append(checkbox, track);

    const actions = document.createElement("div");
    actions.className = "cr-actions";
    const index = rules.indexOf(rule);
    const action = (icon, title, handler, disabled = false) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "icon-btn";
      button.title = title;
      button.setAttribute("aria-label", `${title}: ${rule.name}`);
      button.disabled = disabled;
      button.innerHTML = `<svg class="icon"><use href="#${icon}"/></svg>`;
      button.addEventListener("click", handler);
      return button;
    };
    actions.append(
      action("i-arrow-up", "Move up", () => moveCustomRule(rule.id, -1), index === 0),
      action("i-arrow-down", "Move down", () => moveCustomRule(rule.id, 1), index === rules.length - 1),
      action("i-copy", "Duplicate rule", () => duplicateCustomRule(rule.id)),
      action("i-trash", "Delete rule", () => removeCustomRule(rule.id)),
    );
    row.append(body, toggle, actions);
    host.appendChild(row);
  }
}

function benchRows(record) {
  const oldlen = toInt(record.oldlen);
  const newlen = toInt(record.newlen);
  if (oldlen === null || newlen === null || oldlen < 0 || newlen < 0) return null;
  const delta = newlen - oldlen;
  const rows = [
    { label: "Big deletion", hit: delta <= -RULES.threshold, meta: `delta \u2264 -${fmtInt(RULES.threshold)} B` },
    { label: "Page blanked", hit: newlen === 0 && delta < 0, meta: "newlen = 0" },
    { label: "Mass removal", hit: oldlen > 0 && newlen * 100 <= oldlen * (100 - RULES.massRatioPercent) && delta <= -RULES.massMinBytes, meta: "\u2265 80% removed & \u2265 2000 B" },
  ];
  for (const rule of activeCustomRules()) {
    rows.push({ label: rule.name, hit: ruleMatches(record, rule), meta: ruleCondition(rule), custom: true });
  }
  return rows;
}

function renderBench() {
  const host = $("#bench-results");
  const verdict = $("#bench-verdict");
  if (!host || !verdict) return;
  host.replaceChildren();
  const oldlen = toInt($("#bench-oldlen").value);
  const newlen = toInt($("#bench-newlen").value);
  if (oldlen === null || newlen === null || oldlen < 0 || newlen < 0) {
    verdict.className = "chip";
    verdict.textContent = "enter sizes";
    return;
  }
  const record = { oldlen, newlen };
  const decision = classify(record);
  let firstHit = false;
  for (const row of benchRows(record)) {
    const li = document.createElement("li");
    if (row.hit && !firstHit) { li.className = "hit"; firstHit = true; }
    const icon = document.createElement("span");
    icon.className = "rr-icon";
    icon.innerHTML = `<svg class="icon"><use href="#${row.hit ? "i-check" : "i-close"}"/></svg>`;
    const label = document.createElement("span");
    label.textContent = row.label;
    const meta = document.createElement("span");
    meta.className = "rr-meta";
    meta.textContent = row.meta;
    li.append(icon, label, meta);
    host.appendChild(li);
  }
  verdict.className = `chip${decision.keep ? ` ${decision.reason}` : ""}`;
  verdict.textContent = decision.keep
    ? `keep \u00b7 ${decision.reason === "custom" ? decision.rule : REASON_LABEL[decision.reason]}`
    : "drop";
}

function addCustomRule() {
  const nameInput = $("#custom-rule-name");
  const type = $("#custom-rule-type").value;
  const value = toInt($("#custom-rule-value").value) ?? 0;
  const value2 = toInt($("#custom-rule-value2").value) ?? 0;
  const name = nameInput.value.trim() || `${type} ${value}`;
  if (type !== "blank" && value <= 0) { toast("Enter a value greater than 0"); return; }
  if (type === "min-percent-bytes" && value2 <= 0) { toast("Enter a minimum byte count"); return; }
  if ((settings.customRules || []).some((rule) => rule.name.toLowerCase() === name.toLowerCase())) {
    toast("A rule with that name already exists");
    return;
  }
  settings.customRules = [...(settings.customRules || []), { id: newRuleId(), name, type, value, value2, enabled: true }];
  saveSettings();
  nameInput.value = "";
  invalidateOverview();
  syncControls();
  resetDemo();
  toast(`Rule "${name}" added`);
}

function removeCustomRule(id) {
  settings.customRules = (settings.customRules || []).filter((rule) => rule.id !== id);
  saveSettings();
  invalidateOverview();
  syncControls();
  resetDemo();
  toast("Rule deleted");
}

function toggleCustomRule(id, enabled) {
  settings.customRules = (settings.customRules || []).map((rule) =>
    rule.id === id ? { ...rule, enabled } : rule);
  saveSettings();
  invalidateOverview();
  syncControls();
  resetDemo();
}

function filterSettings(query) {
  const q = query.trim().toLowerCase();
  const nodes = $$("#view-account .setting");
  let shown = 0;
  for (const node of nodes) {
    const match = !q || node.textContent.toLowerCase().includes(q);
    node.hidden = !match;
    if (match) shown += 1;
  }
  $("#settings-search-count").textContent = q ? `${shown} of ${nodes.length} settings` : "all settings";
}

/* --------------------------------------------------------------------------
   Features
   -------------------------------------------------------------------------- */
const FEATURES = [
  {
    title: "Pipeline", icon: "#i-activity",
    items: [
      { icon: "#i-activity", title: "Live public source", desc: "MediaWiki recent-changes API -- free, no account, no API key." },
      { icon: "#i-filter", title: "Filter before Kafka", desc: "NiFi routes only alert-worthy records, so the topic stays clean." },
      { icon: "#i-zap", title: "One JSON record per message", desc: "SplitJson + AttributesToJSON produce exactly one object per Kafka message." },
      { icon: "#i-window", title: "Windowed aggregation", desc: "5-minute tumbling windows with a 10-minute watermark for late data." },
      { icon: "#i-check", title: "Explicit schema", desc: "Spark parses every message with from_json and a declared StructType." },
      { icon: "#i-shield", title: "Defensive re-check", desc: "Spark re-applies the rules so a producer bug cannot flood the console." },
      { icon: "#i-reset", title: "Restart-safe", desc: "Checkpoint locations let the query resume from stored Kafka offsets." },
      { icon: "#i-upload", title: "Fallback replay", desc: "The saved API response runs the same aggregations offline, without Kafka." },
      { icon: "#i-sort", title: "Top-N ranking", desc: "The most affected pages per window, ranked by bytes removed." },
    ],
  },
  {
    title: "Alert rules", icon: "#i-alert",
    items: [
      { icon: "#i-check", title: "Absolute threshold", desc: "delta <= -5 000 B -- the assignment rule, inclusive at the boundary." },
      { icon: "#i-check", title: "Page blanked", desc: "newlen = 0 catches a fully emptied page even when it was small." },
      { icon: "#i-check", title: "Mass removal", desc: ">= 80 % removed and >= 2 000 B catches targeted vandalism." },
      { icon: "#i-sliders", title: "Configurable", desc: "The threshold is a CLI option (--threshold) and a NiFi property, and a slider here." },
      { icon: "#i-clock", title: "Deterministic priority", desc: "big-deletion > page-blanked > mass-removal, in NiFi and Spark alike." },
      { icon: "#i-plus", title: "Custom rules", desc: "Add your own minimum-bytes, minimum-percent or blank-page rule in the builder." },
      { icon: "#i-sliders", title: "Compound rules", desc: "Combine a percentage with a byte floor, or alert when a page is left under a size." },
      { icon: "#i-code", title: "Rule test bench", desc: "See every rule checked in priority order for any oldlen/newlen pair." },
      { icon: "#i-gauge", title: "Threshold presets", desc: "Compare 2 000 / 5 000 / 10 000 B with the records each would keep before choosing." },
      { icon: "#i-save", title: "Rule profiles", desc: "Save the threshold and every custom rule as one named profile, then switch back in a click.", new: true },
      { icon: "#i-sort", title: "Rule priority control", desc: "Move custom rules up or down -- the first match is the reason shown in Alerts.", new: true },
      { icon: "#i-gauge", title: "Per-rule hit stats", desc: "Each rule shows how often it matches and how often it wins first, with a warning when an earlier rule shadows it.", new: true },
      { icon: "#i-copy", title: "Duplicate a rule", desc: "Clone a rule and tweak one value instead of retyping it.", new: true },
      { icon: "#i-download", title: "Export & import rules", desc: "Download the threshold and custom rules as JSON, or load a saved set back in.", new: true },
      { icon: "#i-sparkles", title: "Bench from real records", desc: "Send the last record or a random saved record into the rule test bench.", new: true },
    ],
  },
  {
    title: "The control room", icon: "#i-grid",
    items: [
      { icon: "#i-sun", title: "Light, dark, system", desc: "Every colour is a token; the theme follows the OS unless you choose one." },
      { icon: "#i-sparkles", title: "Instant theme switch", desc: "Theme changes are applied instantly by default -- no colour fade, no flash. A switch brings the fade back.", new: true },
      { icon: "#i-sparkles", title: "Quick presets", desc: "Midnight, ocean, paper, sunset, forest and rose set theme and accent in one click." },
      { icon: "#i-palette", title: "Seven accents + custom", desc: "Violet, blue, teal, amber, rose, emerald, indigo -- or any colour you pick." },
      { icon: "#i-radius", title: "Corners and fonts", desc: "Rounded, soft or sharp corners; interface or monospace; 85-120 % text size." },
      { icon: "#i-layers", title: "Density and transparency", desc: "Comfortable or compact layout, frosted glass on or off." },
      { icon: "#i-sort", title: "Sidebar on either side", desc: "Keep the desktop sidebar on the left or mirror it to the right.", new: true },
      { icon: "#i-mobile", title: "Optional bottom navigation", desc: "Hide the phone quick bar when you prefer the drawer only.", new: true },
      { icon: "#i-bell", title: "Toast control", desc: "Turn the corner confirmation messages off entirely.", new: true },
      { icon: "#i-zap", title: "Screen wake lock", desc: "Keep the screen awake during a long run where the browser allows it.", new: true },
      { icon: "#i-refresh", title: "Update check", desc: "Ask the service worker for a new version and reload into it from Account.", new: true },
      { icon: "#i-zap", title: "Silent reload", desc: "Data updates in place -- no flicker, no entrance animations, no layout jump." },
      { icon: "#i-keyboard", title: "Command palette", desc: "Ctrl K or / to jump anywhere and run actions." },
      { icon: "#i-code", title: "Keyboard shortcuts", desc: "1-8 views, T theme, P pipeline, S step, [ sidebar, M motion." },
      { icon: "#i-play", title: "Live simulator", desc: "Start, pause, step and reset, replaying the fallback at six speeds." },
      { icon: "#i-database", title: "Full real sample", desc: "Every saved real record is replayed, not a trimmed subset." },
      { icon: "#i-gauge", title: "Measured throughput", desc: "The instant run prints how long it took and the records per second." },
      { icon: "#i-sliders", title: "Rules playground", desc: "Type oldlen and newlen and see instantly which rule fires and why." },
      { icon: "#i-clock", title: "Configurable window size", desc: "1, 5 or 15-minute tumbling windows for the demo tables." },
      { icon: "#i-filter", title: "Configurable threshold", desc: "Move the big-deletion cutoff from 1 000 to 20 000 B and watch the demo re-classify." },
      { icon: "#i-sort", title: "Threshold sensitivity", desc: "See how many records each threshold would keep, to justify the choice." },
      { icon: "#i-window", title: "Window timeline", desc: "Event-time columns per closed window, quiet gaps marked, tallest removal first." },
      { icon: "#i-layers", title: "Reason bars", desc: "The alert mix by rule -- big deletion, blanked, mass removal, custom -- as proportional bars." },
      { icon: "#i-grid", title: "Window heatmap", desc: "One cell per window, shaded by bytes removed; click a cell to open its alerts." },
      { icon: "#i-gauge", title: "Run insights", desc: "Biggest deletion, busiest window, top page, average size, editors, pages and sample span at a glance." },
      { icon: "#i-filter", title: "Decision map", desc: "Every saved record plotted by old vs new size with the assignment threshold drawn -- see why each record was kept or dropped." },
      { icon: "#i-layers", title: "Affected pages treemap", desc: "Tile area is bytes removed per page; click a tile to search that page in Alerts." },
      { icon: "#i-clock", title: "UTC clock", desc: "A 24-hour or 12-hour UTC clock in the topbar." },
      { icon: "#i-alert", title: "Alerts explorer", desc: "Search, filter by reason, sort any direction and open every alert in a details dialog." },
      { icon: "#i-download", title: "Export", desc: "Alerts as JSON or CSV; settings or a full backup; import them back." },
      { icon: "#i-save", title: "Remember last session", desc: "Reopen the page and the demo resumes exactly where it stopped." },
      { icon: "#i-eye", title: "Console autoscroll", desc: "Follow the newest line while streaming -- or freeze the view." },
      { icon: "#i-volume", title: "Sound with volume", desc: "A tiny click on kept alerts, with its own volume slider." },
      { icon: "#i-mobile", title: "Mobile ready", desc: "The sidebar becomes a drawer and a bottom nav appears below 960 px -- swipe the drawer away to close it." },
      { icon: "#i-chevron", title: "Edge-swipe drawer", desc: "Swipe in from the left edge to open the mobile navigation.", new: true },
      { icon: "#i-mobile", title: "Bottom-sheet dialogs", desc: "On phones the details dialogs dock to the bottom of the screen, in thumb reach.", new: true },
      { icon: "#i-database", title: "Data explorer", desc: "Browse every saved record with search, verdict filters, sorting and paging; details never show the editor." },
      { icon: "#i-upload", title: "Bring your own records", desc: "Import a MediaWiki recent-changes JSON (or an array) and replay it -- handles are replaced in memory." },
      { icon: "#i-shield", title: "Verified data provenance", desc: "Source, save date, counts, anonymisation note and a SHA-256 of the bundled records." },
      { icon: "#i-activity", title: "Real live sources", desc: "Stream the live Wikipedia API or the local Kafka topic through the bridge -- not only the saved replay." },
      { icon: "#i-zap", title: "Configurable bridge URL", desc: "Point the Local pipeline source at any host or port, not only localhost:8765.", new: true },
      { icon: "#i-user", title: "Editor aggregate", desc: "Distinct editors per window are counted from one-way keys; the handle itself is never stored or shown." },
      { icon: "#i-window", title: "Layout width", desc: "Contained for readable lines or wide for the whole screen." },
      { icon: "#i-info", title: "Diagnostics", desc: "Version, storage used, demo records, alerts, theme and speed, one copy button." },
      { icon: "#i-download", title: "Installable", desc: "Install the control room as an app from the browser (PWA manifest + offline cache)." },
      { icon: "#i-star", title: "Pinned alerts", desc: "Star any alert to keep it, filter to pinned only, and it survives a reload." },
      { icon: "#i-star", title: "Pin reset", desc: "Clear every pinned alert from the danger zone in one confirmed click." },
      { icon: "#i-window", title: "Window drill-down", desc: "Click a window to open exactly its alerts, with a one-click clear." },
      { icon: "#i-sort", title: "Top affected pages", desc: "A leaderboard across every window; click a page to search it in Alerts." },
      { icon: "#i-search", title: "Console search", desc: "Find any line in the console and see the match count as it streams." },
      { icon: "#i-search", title: "Settings search", desc: "Filter the Account controls by name in one keystroke." },
      { icon: "#i-print", title: "Session report", desc: "Download a Markdown report of the run: config, summary, windows, pages and alerts." },
      { icon: "#i-contrast", title: "High contrast", desc: "A stronger palette for both themes, with a contrast switch in Account." },
      { icon: "#i-shield", title: "No trackers", desc: "No external assets, fonts, analytics or network calls -- works offline." },
    ],
  },
  {
    title: "Privacy", icon: "#i-shield",
    items: [
      { icon: "#i-shield", title: "Aggregates only", desc: "Counts, shares and top pages -- never handles, names or IPs." },
      { icon: "#i-check", title: "Hashed editor keys", desc: "Editors are counted with sha2 keys that cannot identify a person." },
      { icon: "#i-check", title: "Public fields only", desc: "title, sizes and timestamp -- nothing beyond what the source offers." },
      { icon: "#i-check", title: "Descriptive user agent", desc: "The NiFi source identifies itself politely and polls once a minute." },
      { icon: "#i-check", title: "Local-only settings", desc: "Preferences live in localStorage; there is no account and no server." },
    ],
  },
];

function featureRow(item) {
  const row = document.createElement("div");
  row.className = "feature";
  const check = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  check.setAttribute("class", "icon");
  const useCheck = document.createElementNS("http://www.w3.org/2000/svg", "use");
  useCheck.setAttribute("href", item.icon);
  check.appendChild(useCheck);
  const body = document.createElement("div");
  const strong = document.createElement("strong");
  strong.textContent = item.title;
  if (item.new) {
    const badge = document.createElement("span");
    badge.className = "badge-new";
    badge.textContent = "new";
    strong.appendChild(badge);
  }
  const small = document.createElement("small");
  small.textContent = item.desc;
  body.append(strong, small);
  row.append(check, body);
  return row;
}

function featureCard(title, iconRef, items, extraClass = "") {
  const card = document.createElement("article");
  card.className = `card feature-card${extraClass ? ` ${extraClass}` : ""}`;
  const head = document.createElement("div");
  head.className = "card-head";
  const h2 = document.createElement("h2");
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("class", "icon");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", iconRef);
  icon.appendChild(use);
  const iconWrap = document.createElement("span");
  iconWrap.className = "feature-icon";
  iconWrap.appendChild(icon);
  h2.append(iconWrap, document.createTextNode(title));
  const count = document.createElement("span");
  count.className = "chip";
  count.textContent = `${items.length} item${items.length === 1 ? "" : "s"}`;
  head.append(h2, count);
  card.appendChild(head);
  for (const item of items) card.appendChild(featureRow(item));
  return card;
}

function renderFeatures(query = "") {
  const q = query.trim().toLowerCase();
  const host = $("#feature-groups");
  host.replaceChildren();
  let shown = 0;
  let total = 0;
  const newItems = [];
  for (const group of FEATURES) {
    total += group.items.length;
    for (const item of group.items) if (item.new) newItems.push(item);
    const items = group.items.filter(
      (item) => !q || `${item.title} ${item.desc}`.toLowerCase().includes(q));
    shown += items.length;
    if (items.length) host.appendChild(featureCard(group.title, group.icon, items));
  }
  if (!q && newItems.length) {
    host.prepend(featureCard(`What's new in v${APP_VERSION}`, "#i-sparkles", newItems, "feature-new-card"));
  }
  if (!shown) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "No feature matches that search.";
    host.appendChild(p);
  }
  $("#feature-count").textContent = q ? `${shown} of ${total} features` : `${total} features`;
  const totalChip = $("#feature-total");
  if (totalChip) totalChip.textContent = fmtInt(total);
  const versionChip = $("#feature-version");
  if (versionChip) versionChip.textContent = APP_VERSION;
}

/* --------------------------------------------------------------------------
   Alert details dialog
   -------------------------------------------------------------------------- */
let dialogAlert = null;

function openAlertDialog(alert) {
  dialogAlert = alert;
  $("#alert-dialog-title").textContent = alert.title;
  const body = $("#alert-dialog-body");
  body.replaceChildren();
  const list = document.createElement("dl");
  list.className = "about-list";
  const rows = [
    ["Reason", REASON_LABEL[alert.reason] || alert.reason],
    ["Window", alert.window ? windowLabel(alert.window) : "-"],
    ["Timestamp", alert.timestamp || "-"],
    ["Old size", `${fmtInt(alert.oldlen)} B`],
    ["New size", `${fmtInt(alert.newlen)} B`],
    ["Delta", `${alert.delta > 0 ? "+" : ""}${fmtInt(alert.delta)} B`],
    ["Bytes removed", humanBytes(alert.removed)],
  ];
  for (const [key, value] of rows) {
    const div = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = key;
    const dd = document.createElement("dd");
    dd.textContent = value;
    div.append(dt, dd);
    list.appendChild(div);
  }
  body.appendChild(list);
  const dialog = $("#alert-dialog");
  if (!dialog.open) {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
}

function closeAlertDialog() {
  const dialog = $("#alert-dialog");
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

/* --------------------------------------------------------------------------
   Command palette
   -------------------------------------------------------------------------- */
const COMMANDS = [
  ...VIEWS.map((view, index) => ({
    label: `Go to ${VIEW_LABEL[view]}`, hint: String(index + 1), icon: ["#i-home", "#i-activity", "#i-alert", "#i-database", "#i-sliders", "#i-grid", "#i-user", "#i-book"][index],
    run: () => showView(view),
  })),
  { label: "Toggle light / dark theme", hint: "T", icon: "#i-sun", run: () => toggleTheme() },
  { label: "Force light theme", hint: "L", icon: "#i-sun", run: () => setTheme("light") },
  { label: "Force dark theme", hint: "D", icon: "#i-moon", run: () => setTheme("dark") },
  { label: "Start / pause the live pipeline", hint: "P", icon: "#i-play", run: () => { showView("pipeline"); toggleDemo(); } },
  { label: "Step one record", hint: "S", icon: "#i-step", run: () => { showView("pipeline"); stepDemo(); } },
  { label: "Reset the demo", hint: "Shift R", icon: "#i-reset", run: () => resetDemo() },
  { label: "Finish the demo instantly", icon: "#i-zap", run: () => { showView("pipeline"); completeDemo(); } },
  { label: "Toggle high contrast", icon: "#i-contrast", run: () => {
    settings.contrast = settings.contrast === "high" ? "normal" : "high"; saveSettings(); applySettings(); syncControls();
  } },
  { label: "Toggle animations", hint: "M", icon: "#i-zap", run: () => {
    settings.motion = !settings.motion; saveSettings(); applySettings(); syncControls();
  } },
  { label: "Toggle instant theme switching", icon: "#i-sparkles", run: () => {
    settings.themeTransition = !settings.themeTransition; saveSettings(); applySettings(); syncControls();
  } },
  { label: "Move the sidebar to the other side", icon: "#i-sort", run: () => {
    settings.sidebarSide = settings.sidebarSide === "right" ? "left" : "right"; saveSettings(); applySettings(); syncControls();
  } },
  { label: "Show / hide the mobile bottom bar", icon: "#i-mobile", run: () => {
    settings.bottomNav = !settings.bottomNav; saveSettings(); applySettings(); syncControls();
  } },
  { label: "Export the current rules", icon: "#i-download", run: () => exportRules() },
  { label: "Check for app updates", icon: "#i-refresh", run: () => { showView("account"); checkForUpdates(); } },
  { label: "Collapse / expand the sidebar", hint: "[", icon: "#i-chevron", run: () => {
    settings.sidebarCollapsed = !settings.sidebarCollapsed; saveSettings(); applySettings(); syncControls();
  } },
  { label: "Export settings", icon: "#i-download", run: () => exportSettings() },
  { label: "Export alerts as JSON", icon: "#i-download", run: () => exportAlerts("json") },
  { label: "Download session report", icon: "#i-print", run: () => sessionReport() },
  { label: "Copy diagnostics", icon: "#i-copy", run: () => copyDiagnostics() },
  { label: "Clear local data", icon: "#i-trash", run: () => clearLocalData() },
];

let paletteIndex = 0;
let paletteFiltered = COMMANDS;

function openPalette() {
  $("#palette").hidden = false;
  const input = $("#palette-input");
  input.value = "";
  paletteIndex = 0;
  renderPalette("");
  input.focus();
}

function closePalette() {
  $("#palette").hidden = true;
}

function renderPalette(query) {
  const q = query.toLowerCase();
  paletteFiltered = COMMANDS.filter((cmd) => cmd.label.toLowerCase().includes(q));
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteFiltered.length - 1));
  const list = $("#palette-list");
  list.replaceChildren();
  if (!paletteFiltered.length) {
    const li = document.createElement("li");
    li.className = "palette-empty";
    li.textContent = "No matching command";
    list.appendChild(li);
    return;
  }
  paletteFiltered.forEach((cmd, index) => {
    const li = document.createElement("li");
    li.className = `palette-item${index === paletteIndex ? " active" : ""}`;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(index === paletteIndex));
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", "icon");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", cmd.icon);
    icon.appendChild(use);
    const span = document.createElement("span");
    span.textContent = cmd.label;
    li.append(icon, span);
    if (cmd.hint) {
      const hint = document.createElement("span");
      hint.className = "palette-hint";
      hint.textContent = cmd.hint;
      li.appendChild(hint);
    }
    li.addEventListener("click", () => { closePalette(); cmd.run(); });
    list.appendChild(li);
  });
}

function runPaletteSelection() {
  const cmd = paletteFiltered[paletteIndex];
  if (!cmd) return;
  closePalette();
  cmd.run();
}

/* --------------------------------------------------------------------------
   Toasts
   -------------------------------------------------------------------------- */
function toast(message) {
  if (!settings.toasts) return;
  const host = $("#toasts");
  const node = document.createElement("div");
  node.className = "toast";
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("class", "icon");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#i-check");
  icon.appendChild(use);
  const text = document.createElement("span");
  text.textContent = message;
  node.append(icon, text);
  host.appendChild(node);
  setTimeout(() => {
    node.classList.add("out");
    setTimeout(() => node.remove(), 220);
  }, 3200);
}

/* --------------------------------------------------------------------------
   Export / import / reset
   -------------------------------------------------------------------------- */
function exportSettings() {
  download("wiki-deletions-settings.json", JSON.stringify(settings, null, 2));
  toast("Settings exported");
}

function exportAlerts(format) {
  if (!demo.alerts.length) { toast("No alerts to export yet"); return; }
  if (format === "csv") {
    const header = "window,title,reason,oldlen,newlen,removed_bytes\n";
    const rows = demo.alerts.map((a) =>
      [a.window || "", a.title, a.reason, a.oldlen, a.newlen, a.removed]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")
    );
    download("wiki-deletions-alerts.csv", header + rows.join("\n"), "text/csv");
  } else {
    download("wiki-deletions-alerts.json", JSON.stringify(
      demo.alerts.map(({ title, reason, oldlen, newlen, removed, timestamp, window }) =>
        ({ title, reason, oldlen, newlen, removed_bytes: removed, timestamp, window })), null, 2));
  }
  toast("Alerts exported");
}

function exportBackup() {
  const payload = {
    app: "Wiki Deletions Control Room",
    version: APP_VERSION,
    exported_at: new Date().toISOString(),
    settings,
    alerts: demo.alerts.map(({ title, reason, oldlen, newlen, removed, timestamp, window }) =>
      ({ title, reason, oldlen, newlen, removed_bytes: removed, timestamp, window })),
  };
  download("wiki-deletions-backup.json", JSON.stringify(payload, null, 2));
  toast("Full backup exported");
}

function mdCell(value) { return String(value).replace(/\|/g, "\\|"); }

function buildSessionReport() {
  const stamp = `${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC`;
  const lines = [];
  const push = (...rows) => lines.push(...rows);
  push("# Wiki Deletions Control Room -- session report", "", `Generated ${stamp}`, "");
  push("## Configuration", "", "| Setting | Value |", "|---|---|",
    `| Alert threshold | ${fmtInt(RULES.threshold)} B |`,
    `| Theme | ${resolvedTheme()} |`,
    `| App version | ${APP_VERSION} |`,
    `| Custom rules | ${activeCustomRules().length ? activeCustomRules().map((r) => `${r.name} (${ruleCondition(r)})`).join("; ") : "none"} |`, "");
  const rate = demo.seen ? ((demo.kept / demo.seen) * 100).toFixed(1) : "0.0";
  push("## Run summary", "", "| Metric | Value |", "|---|---|",
    `| Records seen | ${fmtInt(demo.seen)} |`,
    `| Alerts kept | ${fmtInt(demo.kept)} |`,
    `| Records dropped | ${fmtInt(demo.dropped)} |`,
    `| Distinct editors (hashed) | ${fmtInt(demo.editors.size)} |`,
    `| Keep rate | ${rate}% |`,
    `| Bytes removed | ${humanBytes(demo.bytes)} |`, "");
  push("## Windows", "", "| Window (UTC) | Alerts | Removed | Pages | Editors | Top page |", "|---|---|---|---|---|---|");
  const windows = Array.from(demo.windows.values()).sort((a, b) => a.start.localeCompare(b.start));
  if (!windows.length) push("| - | 0 | 0 B | 0 | 0 | - |");
  for (const win of windows) {
    const top = Array.from(win.pages.entries()).sort((a, b) => b[1].bytes - a[1].bytes)[0];
    push(`| ${windowLabel(win.start)} | ${win.alerts} | ${humanBytes(win.bytes)} | ${win.pages.size} | ${win.editors ? win.editors.size : 0} | ${mdCell(top ? top[0] : "-")} |`);
  }
  const pages = new Map();
  for (const alert of demo.alerts) {
    const page = pages.get(alert.title) || { deletions: 0, bytes: 0 };
    page.deletions += 1;
    page.bytes += alert.removed;
    pages.set(alert.title, page);
  }
  push("", "## Top affected pages", "", "| Page | Alerts | Removed |", "|---|---|---|");
  const ranked = Array.from(pages.entries()).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 10);
  if (!ranked.length) push("| - | 0 | 0 B |");
  for (const [title, data] of ranked) push(`| ${mdCell(title)} | ${data.deletions} | ${humanBytes(data.bytes)} |`);
  push("", "## Latest alerts", "", "| Time | Page | Reason | Removed |", "|---|---|---|---|");
  const latest = demo.alerts.slice(-30).reverse();
  if (!latest.length) push("| - | - | - | - |");
  for (const alert of latest) {
    const reason = alert.reason === "custom" && alert.rule ? alert.rule : (REASON_LABEL[alert.reason] || alert.reason);
    push(`| ${timeLabel(alert.timestamp)} | ${mdCell(alert.title)} | ${mdCell(reason)} | ${humanBytes(alert.removed)} |`);
  }
  push("", "---", "", "Aggregates only -- no editor handles, names or IP addresses.", "");
  return lines.join("\n");
}

function sessionReport() {
  download("wiki-deletions-session.md", buildSessionReport(), "text/markdown");
  toast("Session report downloaded");
}

function importSettings(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      if (!data || typeof data !== "object") throw new Error("not an object");
      const source = data.settings && typeof data.settings === "object" ? data.settings : data;
      const next = { ...DEFAULTS };
      for (const key of Object.keys(DEFAULTS)) if (key in source) next[key] = source[key];
      settings = next;
      saveSettings();
      applySettings();
      applyThreshold();
      applyWindowSize();
      syncControls();
      resetDemo();
      toast(Array.isArray(data.alerts) && data.alerts.length
        ? `Settings imported (${data.alerts.length} saved alerts were not restored)`
        : "Settings imported");
    } catch {
      toast("That file is not a settings backup");
    }
  };
  reader.readAsText(file);
}

function confirmAction(message) {
  return !settings.confirmActions || window.confirm(message);
}

function resetSettings() {
  if (!confirmAction("Reset every setting to its default value?")) return;
  settings = { ...DEFAULTS };
  saveSettings();
  applySettings();
  applyThreshold();
  applyWindowSize();
  syncControls();
  resetDemo();
  toast("Settings reset to defaults");
}

function clearLocalData() {
  if (!confirmAction("Clear settings and the current demo from this browser?")) return;
  storageRemove(SETTINGS_KEY);
  storageRemove(SESSION_KEY);
  storageRemove(DIGEST_KEY);
  settings = { ...DEFAULTS };
  applySettings();
  applyThreshold();
  applyWindowSize();
  syncControls();
  resetDemo();
  renderDigest();
  toast("Local data cleared");
}

function clearAlerts() {
  if (!demo.alerts.length) { toast("No alerts to clear"); return; }
  if (!confirmAction("Clear all collected alerts and restart the demo?")) return;
  resetDemo();
  toast("Alerts cleared");
}

/* --------------------------------------------------------------------------
   Diagnostics
   -------------------------------------------------------------------------- */
function storageBytes() {
  let total = 0;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i) || "";
      total += (key.length + (localStorage.getItem(key) || "").length) * 2;
    }
  } catch { /* private mode */ }
  return total;
}

function renderDiagnostics() {
  const version = $("#diag-version");
  if (!version) return;
  if (!viewVisible("account")) return;
  version.textContent = APP_VERSION;
  $("#diag-storage").textContent = humanBytes(storageBytes());
  $("#diag-records").textContent = fmtInt(demo.records.length);
  $("#diag-alerts").textContent = fmtInt(demo.alerts.length);
  $("#diag-theme").textContent = resolvedTheme();
  $("#diag-speed").textContent = Number(settings.speed) === 0 ? "instant" : `${settings.speed} ms`;
}

function diagnosticsText() {
  return [
    `App: Wiki Deletions Control Room ${APP_VERSION}`,
    `Theme: ${resolvedTheme()} · accent: ${settings.accent} · density: ${settings.density}`,
    `Speed: ${Number(settings.speed) === 0 ? "instant" : `${settings.speed} ms`} · threshold: ${settings.threshold} B`,
    `Demo records: ${demo.records.length} · collected alerts: ${demo.alerts.length}`,
    `Storage used: ${humanBytes(storageBytes())}`,
    "Privacy: aggregates only, no handles, no telemetry",
  ].join("\n");
}

async function copyDiagnostics() {
  await copyText(diagnosticsText());
  toast("Diagnostics copied");
}

/* --------------------------------------------------------------------------
   UTC clock
   -------------------------------------------------------------------------- */
function updateClock() {
  const node = $("#utc-clock");
  if (!node) return;
  const now = new Date();
  const minutes = String(now.getUTCMinutes()).padStart(2, "0");
  if (settings.clock24) {
    node.textContent = `${String(now.getUTCHours()).padStart(2, "0")}:${minutes} UTC`;
  } else {
    const hour = now.getUTCHours() % 12 || 12;
    node.textContent = `${hour}:${minutes} ${now.getUTCHours() < 12 ? "AM" : "PM"} UTC`;
  }
}

/* --------------------------------------------------------------------------
   Install prompt + app updates
   -------------------------------------------------------------------------- */
let installPrompt = null;
let swRegistration = null;

async function checkForUpdates() {
  if (!swRegistration) {
    toast("Update checks need the app served over http(s)");
    return;
  }
  try {
    await swRegistration.update();
    if (swRegistration.waiting || swRegistration.installing) {
      $("#update-reload").hidden = false;
      toast("A new version is downloading -- reload when it is ready");
    } else {
      toast(`You are on the latest version (${APP_VERSION})`);
    }
  } catch {
    toast("Could not check for updates");
  }
}

function applyUpdate() {
  try {
    if (swRegistration && swRegistration.waiting) {
      swRegistration.waiting.postMessage({ type: "SKIP_WAITING" });
    }
  } catch { /* ignore */ }
  location.reload();
}

/* --------------------------------------------------------------------------
   Events
   -------------------------------------------------------------------------- */
function bindEvents() {
  // navigation
  for (const link of $$(".nav-link[data-view]")) {
    link.addEventListener("click", (event) => { event.preventDefault(); showView(link.dataset.view); });
  }
  for (const link of $$(".bottom-link[data-view]")) {
    link.addEventListener("click", () => showView(link.dataset.view));
  }
  $("#bottom-more").addEventListener("click", openDrawer);
  for (const button of $$("[data-goto]")) {
    button.addEventListener("click", () => showView(button.dataset.goto));
  }
  $("#drawer-close").addEventListener("click", closeDrawer);
  $("#menu-btn").addEventListener("click", () => $("#sidebar").classList.contains("open") ? closeDrawer() : openDrawer());
  $("#overlay").addEventListener("click", closeDrawer);

  // Swipe the mobile drawer left to close it.
  const sidebar = $("#sidebar");
  let dragStartX = 0;
  let dragX = null;
  sidebar.addEventListener("touchstart", (event) => {
    if (window.innerWidth > 960 || !sidebar.classList.contains("open")) return;
    dragStartX = event.touches[0].clientX;
    dragX = 0;
    sidebar.classList.add("dragging");
  }, { passive: true });
  sidebar.addEventListener("touchmove", (event) => {
    if (dragX === null) return;
    dragX = Math.min(0, event.touches[0].clientX - dragStartX);
    sidebar.style.transform = `translateX(${dragX}px)`;
  }, { passive: true });
  const endDrag = () => {
    if (dragX === null) return;
    const shouldClose = dragX < -70;
    dragX = null;
    sidebar.classList.remove("dragging");
    sidebar.style.removeProperty("transform");
    if (shouldClose) closeDrawer();
  };
  sidebar.addEventListener("touchend", endDrag);
  sidebar.addEventListener("touchcancel", endDrag);

  // Edge swipe right (from the left edge) opens the drawer on phones.
  let edgeStart = null;
  document.addEventListener("touchstart", (event) => {
    const sidebarNode = $("#sidebar");
    if (window.innerWidth > 960 || sidebarNode.classList.contains("open")) { edgeStart = null; return; }
    const touch = event.touches[0];
    edgeStart = touch.clientX <= 24 ? { x: touch.clientX, y: touch.clientY } : null;
  }, { passive: true });
  document.addEventListener("touchmove", (event) => {
    if (!edgeStart) return;
    const touch = event.touches[0];
    const dx = touch.clientX - edgeStart.x;
    const dy = Math.abs(touch.clientY - edgeStart.y);
    if (dx > 52 && dx > dy * 1.5) { edgeStart = null; openDrawer(); }
    else if (dy > 40 || dx < -10) edgeStart = null;
  }, { passive: true });
  document.addEventListener("touchend", () => { edgeStart = null; }, { passive: true });

  // Long labels become tooltips, which matters in the collapsed icon rail.
  for (const link of $$(".sidebar .nav-link")) {
    const label = link.querySelector("span")?.textContent?.trim();
    if (label) link.title = label;
  }

  // theme
  $("#theme-toggle").addEventListener("click", toggleTheme);
  $("#sidebar-theme").addEventListener("click", toggleTheme);
  $("#avatar-btn").addEventListener("click", () => showView("account"));
  darkQuery.addEventListener("change", () => {
    if (settings.theme !== "system") return;
    applyThemeChange(() => {}, { save: false });
    renderDiagnostics();
  });
  for (const seg of $$("#theme-seg .seg")) {
    seg.addEventListener("click", () => setTheme(seg.dataset.themeChoice));
  }
  for (const preset of $$("#theme-presets .preset")) {
    preset.addEventListener("click", () => {
      const map = {
        midnight: { theme: "dark", accent: "violet" },
        ocean: { theme: "dark", accent: "blue" },
        paper: { theme: "light", accent: "teal" },
        sunset: { theme: "light", accent: "amber" },
        forest: { theme: "dark", accent: "emerald" },
        rose: { theme: "light", accent: "rose" },
      };
      const choice = map[preset.dataset.preset];
      if (!choice) return;
      settings.accent = choice.accent;
      applyThemeChange(() => { settings.theme = choice.theme; });
      toast(`${preset.textContent.trim()} applied`);
    });
  }
  for (const sw of $$("#accent-swatches .swatch[data-accent]")) {
    sw.addEventListener("click", () => { settings.accent = sw.dataset.accent; saveSettings(); applySettings(); syncControls(); });
  }
  $("#accent-custom").addEventListener("input", (event) => {
    settings.accent = "custom";
    settings.accentCustom = event.target.value;
    saveSettings();
    applySettings();
    syncControls();
  });
  for (const seg of $$("#density-seg .seg")) {
    seg.addEventListener("click", () => { settings.density = seg.dataset.density; saveSettings(); applySettings(); syncControls(); });
  }
  for (const seg of $$("#width-seg .seg")) {
    seg.addEventListener("click", () => { settings.width = seg.dataset.width; saveSettings(); applySettings(); syncControls(); });
  }
  for (const seg of $$("#contrast-seg .seg")) {
    seg.addEventListener("click", () => { settings.contrast = seg.dataset.contrast; saveSettings(); applySettings(); syncControls(); });
  }
  for (const seg of $$("#sidebar-seg .seg")) {
    seg.addEventListener("click", () => { settings.sidebarCollapsed = seg.dataset.sidebar === "collapsed"; saveSettings(); applySettings(); syncControls(); });
  }
  for (const seg of $$("#sidebar-side-seg .seg")) {
    seg.addEventListener("click", () => { settings.sidebarSide = seg.dataset.sidebarSide; saveSettings(); applySettings(); syncControls(); });
  }
  for (const seg of $$("#corners-seg .seg")) {
    seg.addEventListener("click", () => { settings.corners = seg.dataset.corners; saveSettings(); applySettings(); syncControls(); });
  }
  for (const seg of $$("#font-seg .seg")) {
    seg.addEventListener("click", () => { settings.font = seg.dataset.font; saveSettings(); applySettings(); syncControls(); });
  }
  $("#font-scale").addEventListener("input", (event) => {
    settings.fontScale = Number(event.target.value);
    $("#font-scale-label").textContent = settings.fontScale;
    applySettings();
    saveSettings();
  });
  $("#motion-toggle").addEventListener("change", (event) => { settings.motion = event.target.checked; saveSettings(); applySettings(); });
  $("#transparency-toggle").addEventListener("change", (event) => { settings.transparency = event.target.checked; saveSettings(); applySettings(); });
  $("#silent-toggle").addEventListener("change", (event) => { settings.silentReload = event.target.checked; saveSettings(); });
  $("#theme-transition-toggle").addEventListener("change", (event) => { settings.themeTransition = event.target.checked; saveSettings(); applySettings(); });
  $("#bottomnav-toggle").addEventListener("change", (event) => { settings.bottomNav = event.target.checked; saveSettings(); applySettings(); });
  $("#toast-toggle").addEventListener("change", (event) => { settings.toasts = event.target.checked; saveSettings(); });
  $("#wakelock-toggle").addEventListener("change", (event) => {
    settings.wakeLock = event.target.checked;
    saveSettings();
    if (settings.wakeLock && demo.running) requestWakeLock();
    if (!settings.wakeLock) releaseWakeLock();
  });

  // notifications
  $("#notify-toggle").addEventListener("change", async (event) => {
    settings.notifications = event.target.checked;
    if (settings.notifications && "Notification" in window && Notification.permission === "default") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { settings.notifications = false; event.target.checked = false; toast("Notifications were not granted"); }
    }
    saveSettings();
  });
  $("#sound-toggle").addEventListener("change", (event) => { settings.sound = event.target.checked; saveSettings(); });
  $("#sound-volume").addEventListener("input", (event) => {
    settings.soundVolume = Number(event.target.value);
    $("#sound-volume-label").textContent = settings.soundVolume;
    saveSettings();
  });
  $("#digest-toggle").addEventListener("change", (event) => { settings.digest = event.target.checked; saveSettings(); });

  // data & behaviour
  $("#default-view").addEventListener("change", (event) => { settings.defaultView = event.target.value; saveSettings(); });
  $("#autostart-toggle").addEventListener("change", (event) => { settings.autoStart = event.target.checked; saveSettings(); });
  $("#default-speed").addEventListener("change", (event) => {
    settings.speed = Number(event.target.value);
    saveSettings();
    renderSpeed();
    if (demo.running) { clearInterval(demo.timer); demo.timer = setInterval(tick, settings.speed || 600); }
  });
  $("#console-limit").addEventListener("change", (event) => { settings.consoleLimit = Number(event.target.value); saveSettings(); });
  $("#autoscroll-toggle").addEventListener("change", (event) => { settings.autoScroll = event.target.checked; saveSettings(); });
  $("#showdropped-toggle").addEventListener("change", (event) => { settings.showDropped = event.target.checked; saveSettings(); });
  $("#clock-toggle").addEventListener("change", (event) => { settings.clock24 = event.target.checked; saveSettings(); updateClock(); });
  $("#remember-toggle").addEventListener("change", (event) => {
    settings.remember = event.target.checked;
    saveSettings();
    if (!settings.remember) clearSession();
  });
  $("#confirm-toggle").addEventListener("change", (event) => { settings.confirmActions = event.target.checked; saveSettings(); });
  $("#settings-search").addEventListener("input", (event) => filterSettings(event.target.value));

  // threshold + playground
  for (const seg of $$("#window-seg .seg")) {
    seg.addEventListener("click", () => setWindowSize(seg.dataset.window));
  }
  $("#threshold-range").addEventListener("input", (event) => {
    $("#threshold-label").textContent = fmtInt(Number(event.target.value));
  });
  $("#threshold-range").addEventListener("change", (event) => {
    settings.threshold = Number(event.target.value);
    applyThreshold();
    applyWindowSize();
    saveSettings();
    syncControls();
    resetDemo();
    toast(`Alert threshold set to ${fmtInt(settings.threshold)} B`);
  });
  $("#pg-oldlen").addEventListener("input", updatePlayground);
  $("#pg-newlen").addEventListener("input", updatePlayground);
  for (const preset of $$("#builder-presets .preset")) {
    preset.addEventListener("click", () => setThreshold(preset.dataset.preset));
  }
  $("#custom-rule-add").addEventListener("click", addCustomRule);
  $("#rule-profile-save").addEventListener("click", saveRuleProfile);
  $("#rules-export").addEventListener("click", exportRules);
  $("#rules-import-btn").addEventListener("click", () => $("#rules-import").click());
  $("#rules-import").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (file) importRules(file);
    event.target.value = "";
  });
  $("#bench-use-last").addEventListener("click", () => benchFromRecord(demo.last?.record));
  $("#bench-random").addEventListener("click", benchRandomRecord);
  $("#custom-rule-type").addEventListener("change", (event) => {
    const type = event.target.value;
    $("#custom-rule-value2-field").hidden = type !== "min-percent-bytes";
    $("#custom-rule-value-label").textContent = type === "max-newlen" ? "Max new bytes" : "Value";
  });
  $("#bench-oldlen").addEventListener("input", renderBench);
  $("#bench-newlen").addEventListener("input", renderBench);
  $("#collapse-btn").addEventListener("click", () => {
    settings.sidebarCollapsed = !settings.sidebarCollapsed;
    saveSettings();
    applySettings();
    syncControls();
  });

  // demo
  $("#demo-toggle").addEventListener("click", toggleDemo);
  $("#demo-step").addEventListener("click", stepDemo);
  $("#demo-reset").addEventListener("click", resetDemo);

  // modern speed dropdown
  $("#speed-trigger").addEventListener("click", (event) => { event.stopPropagation(); toggleSpeedMenu(); });
  $("#speed-trigger").addEventListener("keydown", (event) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) { event.preventDefault(); openSpeedMenu(); }
  });
  $("#speed-list").addEventListener("click", (event) => {
    const option = event.target.closest(".dropdown-option");
    if (!option) return;
    setSpeed(option.dataset.value);
    closeSpeedMenu();
    $("#speed-trigger").focus();
  });
  $("#speed-list").addEventListener("keydown", (event) => {
    const options = $$("#speed-list .dropdown-option");
    const index = options.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? Math.min(index + 1, options.length - 1) : Math.max(index - 1, 0);
      options[next].focus();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (index >= 0) { setSpeed(options[index].dataset.value); closeSpeedMenu(); $("#speed-trigger").focus(); }
    } else if (event.key === "Escape" || event.key === "Tab") {
      closeSpeedMenu();
      $("#speed-trigger").focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (!$("#speed-dropdown").contains(event.target)) closeSpeedMenu();
  });
  $("#console-clear").addEventListener("click", () => consoleEl.replaceChildren());
  $("#demo-finish").addEventListener("click", completeDemo);
  $("#demo-soft-refresh").addEventListener("click", () => {
    renderAll();
    renderBuilder();
    if (!settings.silentReload) toast("View refreshed in place");
  });
  for (const seg of $$("#console-filter .seg")) {
    seg.addEventListener("click", () => {
      for (const other of $$("#console-filter .seg")) other.classList.remove("active");
      seg.classList.add("active");
      consoleEl.dataset.filter = seg.dataset.console;
    });
  }
  $("#console-search").addEventListener("input", applyConsoleSearch);

  // alerts explorer
  $("#alert-search").addEventListener("input", renderAlerts);
  $("#alert-sort").addEventListener("change", renderAlerts);
  $("#alert-min-bytes").addEventListener("input", renderAlerts);
  $("#alert-page-size").addEventListener("change", (event) => {
    settings.alertPageSize = String(event.target.value);
    saveSettings();
    renderAlerts();
  });
  $("#alert-pinned-filter").addEventListener("click", () => { pinnedOnly = !pinnedOnly; renderAlerts(); });
  $("#alert-window-clear").addEventListener("click", () => { windowFilter = null; renderAlerts(); });
  $("#alert-dir").addEventListener("click", () => {
    alertDir = alertDir === "desc" ? "asc" : "desc";
    $("#alert-dir use").setAttribute("href", alertDir === "desc" ? "#i-arrow-down" : "#i-arrow-up");
    renderAlerts();
  });
  for (const seg of $$("#reason-filter .seg")) {
    seg.addEventListener("click", () => {
      for (const other of $$("#reason-filter .seg")) other.classList.remove("active");
      seg.classList.add("active");
      renderAlerts();
    });
  }
  $("#export-json").addEventListener("click", () => exportAlerts("json"));
  $("#export-csv").addEventListener("click", () => exportAlerts("csv"));
  $("#alerts-export").addEventListener("click", () => exportAlerts("json"));
  $("#alerts-clear").addEventListener("click", clearAlerts);
  for (const node of $$("[data-close-dialog]")) node.addEventListener("click", closeAlertDialog);
  $("#alert-dialog-copy").addEventListener("click", async () => {
    if (!dialogAlert) return;
    // Never copy an editor handle, even if one ever ends up on the object.
    const { user, ...safe } = dialogAlert;
    await copyText(JSON.stringify(safe, null, 2));
    toast("Alert JSON copied");
  });

  // data explorer
  $("#records-search").addEventListener("input", () => { recordsPage = 0; renderRecords(); });
  $("#records-page-size").addEventListener("change", (event) => {
    settings.recordsPageSize = Number(event.target.value);
    saveSettings();
    recordsPage = 0;
    renderRecords();
  });
  $("#records-sort").addEventListener("change", () => { recordsPage = 0; renderRecords(); });
  for (const seg of $$("#records-filter .seg")) {
    seg.addEventListener("click", () => {
      for (const other of $$("#records-filter .seg")) other.classList.remove("active");
      seg.classList.add("active");
      recordsPage = 0;
      renderRecords();
    });
  }
  $("#records-prev").addEventListener("click", () => { recordsPage = Math.max(0, recordsPage - 1); renderRecords(); });
  $("#records-next").addEventListener("click", () => { recordsPage += 1; renderRecords(); });
  $("#records-page-jump").addEventListener("change", (event) => {
    const value = toInt(event.target.value);
    if (value === null) return;
    recordsPage = Math.max(0, value - 1);
    renderRecords();
  });

  // record source + pins
  $("#records-import-btn").addEventListener("click", () => $("#records-import").click());
  $("#records-import").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (file) importRecords(file);
    event.target.value = "";
  });
  $("#records-sample-btn").addEventListener("click", () => {
    setRecordSource(bundledRecords.slice(), "the bundled sample", (typeof window !== "undefined" && window.DEMO_META) || null);
    toast("Bundled sample restored");
  });
  $("#source-live-wiki").addEventListener("click", () => setLiveMode("wiki"));
  $("#source-kafka").addEventListener("click", () => setLiveMode("kafka"));
  $("#source-sample").addEventListener("click", () => setLiveMode("sample"));
  $("#bridge-url").addEventListener("change", (event) => {
    settings.bridgeUrl = event.target.value.trim() || "http://localhost:8765";
    event.target.value = settings.bridgeUrl;
    saveSettings();
    if (live.mode === "kafka" && demo.running) { stopLive(); connectKafka(); }
    updateLiveSourceStatus();
  });
  $("#reset-pins").addEventListener("click", () => {
    if (!pinned.size) { toast("No pinned alerts"); return; }
    if (!confirmAction("Remove every pinned alert?")) return;
    pinned.clear();
    savePins();
    renderAlerts();
    toast("Pins cleared");
  });

  // features
  $("#feature-search").addEventListener("input", (event) => renderFeatures(event.target.value));

  // profile
  $("#profile-name").addEventListener("input", (event) => { settings.displayName = event.target.value; saveSettings(); syncControls(); });
  $("#profile-role").addEventListener("input", (event) => { settings.role = event.target.value; saveSettings(); });

  // backup / danger
  $("#settings-export").addEventListener("click", exportSettings);
  $("#settings-import-btn").addEventListener("click", () => $("#settings-import").click());
  $("#settings-import").addEventListener("change", (event) => { const file = event.target.files[0]; if (file) importSettings(file); event.target.value = ""; });
  $("#backup-export").addEventListener("click", exportBackup);
  $("#report-export").addEventListener("click", sessionReport);
  $("#reset-settings").addEventListener("click", resetSettings);
  $("#clear-data").addEventListener("click", clearLocalData);
  $("#copy-diagnostics").addEventListener("click", copyDiagnostics);

  // install
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
    $("#install-btn").hidden = false;
  });
  $("#install-btn").addEventListener("click", async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    $("#install-btn").hidden = true;
  });
  $("#update-check").addEventListener("click", checkForUpdates);
  $("#update-reload").addEventListener("click", applyUpdate);

  // copy buttons in docs
  for (const button of $$("[data-copy]")) {
    button.addEventListener("click", async () => {
      await copyText(button.dataset.copy);
      toast("Copied to clipboard");
    });
  }

  // palette
  $("#search-trigger").addEventListener("click", openPalette);
  for (const node of $$("[data-close-palette]")) node.addEventListener("click", closePalette);
  $("#palette-input").addEventListener("input", (event) => renderPalette(event.target.value));
  $("#palette-input").addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") { event.preventDefault(); paletteIndex = Math.min(paletteIndex + 1, paletteFiltered.length - 1); renderPalette(event.target.value); }
    else if (event.key === "ArrowUp") { event.preventDefault(); paletteIndex = Math.max(paletteIndex - 1, 0); renderPalette(event.target.value); }
    else if (event.key === "Enter") { event.preventDefault(); runPaletteSelection(); }
  });

  // shortcuts
  document.addEventListener("keydown", (event) => {
    const target = event.target;
    const typing = (target instanceof Element && target.matches("input, textarea, select"))
      || Boolean(target && target.isContentEditable);
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); openPalette(); return; }
    if (event.key === "Escape") { closePalette(); closeDrawer(); closeAlertDialog(); return; }
    if (typing) return;
    const key = event.key;
    const k = key.toLowerCase();
    if (key === "/") { event.preventDefault(); openPalette(); }
    else if (k === "t") toggleTheme();
    else if (k === "l") setTheme("light");
    else if (k === "d") setTheme("dark");
    else if (k === "p") toggleDemo();
    else if (k === "s") stepDemo();
    else if (key === "R") resetDemo();
    else if (key === "[") {
      settings.sidebarCollapsed = !settings.sidebarCollapsed;
      saveSettings(); applySettings(); syncControls();
    }
    else if (k === "m") {
      settings.motion = !settings.motion;
      saveSettings(); applySettings(); syncControls();
    }
    else if (key === "?") showView("features");
    else if (/^[1-8]$/.test(key)) showView(VIEWS[Number(key) - 1]);
  });

  window.addEventListener("resize", () => { if (window.innerWidth > 960) closeDrawer(); }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && demo.running && settings.wakeLock) requestWakeLock();
  });

  // clock
  updateClock();
  setInterval(updateClock, 15000);
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */
function init() {
  applySettings();
  applyThreshold();
  applyWindowSize();
  syncControls();
  bindEvents();
  renderFeatures();
  renderOverviewStats();
  restoreSession();
  showView(location.hash ? location.hash.slice(1) : settings.defaultView, { push: false });
  // A hash typed in the address bar or a Back step must switch the view too.
  window.addEventListener("hashchange", () => showView(location.hash.slice(1), { push: false }));
  renderAll();
  updateDemoControls();
  updateLiveSourceStatus();
  renderProvenance();
  renderHeroTerminal();
  renderDigest();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", async () => {
      try {
        swRegistration = await navigator.serviceWorker.register("sw.js");
        swRegistration.addEventListener("updatefound", () => {
          const button = $("#update-reload");
          if (button) button.hidden = false;
        });
      } catch { /* offline or unsupported -- the app still works */ }
    });
  }
}

if (typeof document !== "undefined") init();

/* Node exports -- the tests compare these rules with spark/wiki_deletions_lib.py. */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { classify, windowStart, humanBytes, toInt, RULES };
}
