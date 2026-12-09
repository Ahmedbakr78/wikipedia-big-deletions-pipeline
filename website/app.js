/* ==========================================================================
   Wiki Deletions Control Room -- app.js
   No frameworks, no network, no trackers. Everything below is local.
   ========================================================================== */
"use strict";

const APP_VERSION = "1.1.0";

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

function windowLabel(startIso, minutes = 5) {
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

const DEFAULTS = {
  theme: "system",            // light | dark | system
  accent: "violet",           // violet | blue | teal | amber | rose | custom
  accentCustom: "#7c5cff",
  density: "comfortable",     // comfortable | compact
  corners: "rounded",         // rounded | soft | sharp
  font: "ui",                 // ui | mono
  fontScale: 100,             // 85 .. 120
  motion: true,
  transparency: true,
  silentReload: true,
  notifications: false,
  sound: false,
  soundVolume: 30,            // 0 .. 100
  digest: true,
  autoStart: true,
  speed: 16,                 // ms between records (16 = Max, 0 = Instant)
  consoleLimit: 300,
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
  root.dataset.contrast = settings.contrast;
  root.dataset.corners = settings.corners;
  root.dataset.font = settings.font;
  root.dataset.transparency = settings.transparency ? "on" : "off";
  root.dataset.motion = settings.motion ? "full" : "reduced";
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
  timer: null,
  running: false,
};

const consoleEl = typeof document !== "undefined" ? $("#console") : null;

function addRecord(record) {
  const decision = classify(record);
  demo.seen += 1;
  if (!decision.keep) {
    demo.dropped += 1;
    return decision;
  }
  const oldlen = toInt(record.oldlen);
  const newlen = toInt(record.newlen);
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
    const page = win.pages.get(alert.title) || { deletions: 0, bytes: 0 };
    page.deletions += 1;
    page.bytes += alert.removed;
    win.pages.set(alert.title, page);
  }
  return decision;
}

function appendConsole(record, decision) {
  if (!settings.showDropped && !decision.keep) return;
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

  if (!settings.silentReload && settings.motion) {
    line.style.opacity = "0";
    requestAnimationFrame(() => { line.style.opacity = "1"; });
  }
  consoleEl.appendChild(line);
  while (consoleEl.children.length > settings.consoleLimit) consoleEl.removeChild(consoleEl.firstChild);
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
  $("#live-rate").textContent = `${demo.seen ? Math.round((demo.kept / demo.seen) * 100) : 0}%`;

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

  const progress = demo.records.length ? Math.round((demo.index / demo.records.length) * 100) : 0;
  $("#progress-bar").style.width = `${progress}%`;
  $("#progress-label").textContent = `${demo.index} / ${demo.records.length}`;

  $("#nav-alert-count").textContent = fmtInt(demo.kept);
  $("#alerts-count-chip").textContent = `${fmtInt(demo.kept)} alerts`;
  renderDiagnostics();
}

function renderChartAndWindows() {
  const chart = $("#window-chart");
  const tbody = $("#window-table tbody");
  chart.replaceChildren();
  tbody.replaceChildren();

  const windows = Array.from(demo.windows.values()).sort((a, b) => a.start.localeCompare(b.start));
  if (!windows.length) {
    const p = document.createElement("p");
    p.className = "empty-row";
    p.textContent = "Aggregates appear here as windows close.";
    chart.appendChild(p);
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    const td = document.createElement("td");
    td.colSpan = 5;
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
      [top ? top[0] : "-", ""],
    ];
    cells.forEach(([text, cls], index) => {
      const td = document.createElement("td");
      if (cls) td.className = cls;
      if (index === 0) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "link-btn";
        button.textContent = text;
        button.title = "Show only this window in Alerts";
        button.addEventListener("click", () => {
          windowFilter = win.start;
          showView("alerts");
          renderAlerts();
        });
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
      [alert.window ? windowLabel(alert.window) : timeLabel(alert.timestamp), ""],
      [alert.title, "alert-title"],
      [null, "reason-cell"],
      [humanBytes(alert.removed), "num"],
      [`${fmtInt(alert.oldlen)} -> ${fmtInt(alert.newlen)}`, "num hide-sm"],
    ];
    for (const [text, cls] of cells) {
      const td = document.createElement("td");
      if (cls) td.className = cls;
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

function renderOverviewStats() {
  const agg = { total: demo.records.length, kept: 0, dropped: 0, bytes: 0 };
  for (const record of demo.records) {
    const decision = classify(record);
    if (decision.keep) {
      agg.kept += 1;
      agg.bytes += toInt(record.oldlen) - toInt(record.newlen);
    } else {
      agg.dropped += 1;
    }
  }
  $('[data-stat="total"]').textContent = fmtInt(agg.total);
  $('[data-stat="kept"]').textContent = fmtInt(agg.kept);
  $('[data-stat="dropped"]').textContent = fmtInt(agg.dropped);
  $('[data-stat="bytes"]').textContent = humanBytes(agg.bytes);
}

function renderAll() {
  renderStats();
  renderChartAndWindows();
  renderAlerts();
  renderMiniAlerts();
  renderPageLeaderboard();
  renderOverviewStats();
}

/* --------------------------------------------------------------------------
   Demo controls
   -------------------------------------------------------------------------- */
function updateDemoControls() {
  const toggle = $("#demo-toggle");
  toggle.innerHTML = demo.running
    ? '<svg class="icon"><use href="#i-pause"/></svg><span>Pause</span>'
    : '<svg class="icon"><use href="#i-play"/></svg><span>Start</span>';
  const pill = $("#live-pill");
  const label = $("#live-label");
  pill.classList.toggle("live", demo.running);
  pill.classList.toggle("done", !demo.running && demo.index >= demo.records.length && demo.records.length > 0);
  label.textContent = demo.running ? "Streaming" : demo.index >= demo.records.length && demo.index > 0 ? "Finished" : demo.index > 0 ? "Paused" : "Idle";
  $("#nav-live-dot").hidden = !demo.running;
}

function startDemo() {
  if (demo.running) return;
  if (demo.index >= demo.records.length) resetDemo();
  const speed = Number(settings.speed);
  if (speed === 0) { completeDemo(); return; }
  demo.running = true;
  clearInterval(demo.timer);
  demo.timer = setInterval(tick, speed || 600);
  updateDemoControls();
}

function pauseDemo() {
  demo.running = false;
  clearInterval(demo.timer);
  demo.timer = null;
  updateDemoControls();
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
  renderAll();
  if (decision.keep && settings.sound) playClick();
}

function stepDemo() {
  if (demo.index >= demo.records.length) return;
  const record = demo.records[demo.index];
  demo.index += 1;
  const decision = addRecord(record);
  appendConsole(record, decision);
  saveSession();
  renderAll();
  updateDemoControls();
}

function completeDemo() {
  if (!demo.records.length) return;
  if (demo.index >= demo.records.length) { finishDemo(); return; }
  pauseDemo();
  const started = performance.now();
  while (demo.index < demo.records.length) {
    const record = demo.records[demo.index];
    demo.index += 1;
    const decision = addRecord(record);
    appendConsole(record, decision);
  }
  const elapsed = performance.now() - started;
  saveSession();
  renderAll();
  updateDemoControls();
  const line = document.createElement("p");
  line.className = "console-line dim";
  const rate = elapsed > 0 ? Math.round(demo.records.length / (elapsed / 1000)) : demo.records.length;
  line.textContent = `Run complete: ${demo.records.length} records in ${elapsed.toFixed(1)} ms (~${fmtInt(rate)} records/s).`;
  consoleEl.appendChild(line);
  while (consoleEl.children.length > settings.consoleLimit) consoleEl.removeChild(consoleEl.firstChild);
  if (settings.autoScroll) consoleEl.scrollTop = consoleEl.scrollHeight;
  finishDemo();
}

function resetDemo() {
  pauseDemo();
  clearSession();
  windowFilter = null;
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
  consoleEl.replaceChildren();
  const welcome = document.createElement("p");
  welcome.className = "console-line dim";
  welcome.textContent = "Pipeline reset. Press Start to stream the fallback records.";
  consoleEl.appendChild(welcome);
  applyConsoleSearch();
  renderAll();
  updateDemoControls();
}

function finishDemo() {
  toast("Demo finished: all fallback records processed");
  if (settings.digest) {
    toast(`Summary: ${demo.kept} kept, ${demo.dropped} dropped, ${humanBytes(demo.bytes)} removed`);
  }
  if (settings.notifications && "Notification" in window && Notification.permission === "granted") {
    new Notification("Wiki Deletions pipeline", {
      body: `${demo.kept} alerts kept, ${demo.dropped} records dropped.`,
    });
  }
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
function saveSession() {
  if (!settings.remember) return;
  storageSet(SESSION_KEY, { index: demo.index, threshold: settings.threshold });
}

function restoreSession() {
  if (!settings.remember) return;
  const saved = storageGet(SESSION_KEY, null);
  if (!saved || !Number.isInteger(saved.index) || saved.index <= 0) return;
  if (Number(saved.threshold) !== Number(settings.threshold)) return;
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
const VIEWS = ["overview", "pipeline", "alerts", "builder", "features", "account", "docs"];
const VIEW_LABEL = { overview: "Overview", pipeline: "Live pipeline", alerts: "Alerts", builder: "Rules builder", features: "Features", account: "Account", docs: "Docs" };

function showView(id, { push = true } = {}) {
  if (!VIEWS.includes(id)) id = "overview";
  for (const view of $$(".view")) {
    const active = view.id === `view-${id}`;
    view.hidden = !active;
    view.classList.toggle("active", active);
  }
  for (const link of $$(".nav-link")) link.classList.toggle("active", link.dataset.view === id);
  for (const link of $$(".bottom-link")) link.classList.toggle("active", link.dataset.view === id);
  $("#crumb-current").textContent = VIEW_LABEL[id];
  document.title = `${VIEW_LABEL[id]} · Wiki Deletions Control Room`;
  if (push) history.replaceState(null, "", `#${id}`);
  closeDrawer();
  window.scrollTo({ top: 0, behavior: "instant" });
  if (id === "builder") renderBuilder();
  if (id === "pipeline" && settings.autoStart && !demo.running && demo.index === 0) startDemo();
}

function openDrawer() {
  $("#sidebar").classList.add("open");
  $("#overlay").hidden = false;
  document.body.classList.add("drawer-open");
  $("#menu-btn").setAttribute("aria-expanded", "true");
}

function closeDrawer() {
  $("#sidebar").classList.remove("open");
  $("#overlay").hidden = true;
  document.body.classList.remove("drawer-open");
  $("#menu-btn").setAttribute("aria-expanded", "false");
}

/* --------------------------------------------------------------------------
   Theme
   -------------------------------------------------------------------------- */
function toggleTheme() {
  settings.theme = resolvedTheme() === "dark" ? "light" : "dark";
  saveSettings();
  applySettings();
  syncControls();
}

function setTheme(theme) {
  settings.theme = theme;
  saveSettings();
  applySettings();
  syncControls();
}

/* --------------------------------------------------------------------------
   Sync every control with the saved settings
   -------------------------------------------------------------------------- */
function syncControls() {
  for (const seg of $$("#theme-seg .seg")) seg.classList.toggle("active", seg.dataset.theme === settings.theme);
  for (const sw of $$("#accent-swatches .swatch")) sw.classList.toggle("active", sw.dataset.accent === settings.accent);
  $("#accent-custom").value = settings.accentCustom;
  for (const seg of $$("#density-seg .seg")) seg.classList.toggle("active", seg.dataset.density === settings.density);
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
  $("#showdropped-toggle").checked = settings.showDropped;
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

function renderSensitivity() {
  const host = $("#pg-sensitivity");
  if (!host) return;
  host.replaceChildren();
  const total = demo.records.length || 1;
  for (const threshold of [1000, 2500, 5000, 10000, 20000]) {
    const kept = demo.records.reduce((n, record) => n + (classify(record, threshold).keep ? 1 : 0), 0);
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
  saveSettings();
  syncControls();
  resetDemo();
  toast(`Aggregation window set to ${next} minute${next === 1 ? "" : "s"}`);
}

function ruleCondition(rule) {
  if (rule.type === "blank") return "newlen = 0";
  if (rule.type === "min-bytes") return `removed \u2265 ${fmtInt(Number(rule.value) || 0)} B`;
  return `removed \u2265 ${Number(rule.value) || 0}%`;
}

function newRuleId() {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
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
      const kept = demo.records.reduce((n, record) => n + (classify(record, value).keep ? 1 : 0), 0);
      count.textContent = `${kept} kept`;
    }
  }
  $("#builder-rule-count").textContent = `${3 + activeCustomRules().length} rules`;
  renderCustomRules();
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
    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-btn";
    del.title = "Delete rule";
    del.setAttribute("aria-label", `Delete rule ${rule.name}`);
    del.innerHTML = '<svg class="icon"><use href="#i-trash"/></svg>';
    del.addEventListener("click", () => removeCustomRule(rule.id));
    row.append(body, toggle, del);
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
  const name = nameInput.value.trim() || `${type} ${value}`;
  if (type !== "blank" && value <= 0) { toast("Enter a value greater than 0"); return; }
  if ((settings.customRules || []).some((rule) => rule.name.toLowerCase() === name.toLowerCase())) {
    toast("A rule with that name already exists");
    return;
  }
  settings.customRules = [...(settings.customRules || []), { id: newRuleId(), name, type, value, enabled: true }];
  saveSettings();
  nameInput.value = "";
  syncControls();
  resetDemo();
  toast(`Rule "${name}" added`);
}

function removeCustomRule(id) {
  settings.customRules = (settings.customRules || []).filter((rule) => rule.id !== id);
  saveSettings();
  syncControls();
  resetDemo();
  toast("Rule deleted");
}

function toggleCustomRule(id, enabled) {
  settings.customRules = (settings.customRules || []).map((rule) =>
    rule.id === id ? { ...rule, enabled } : rule);
  saveSettings();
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
      { icon: "#i-code", title: "Rule test bench", desc: "See every rule checked in priority order for any oldlen/newlen pair." },
      { icon: "#i-gauge", title: "Threshold presets", desc: "Compare 2 000 / 5 000 / 10 000 B with the records each would keep before choosing." },
    ],
  },
  {
    title: "The control room", icon: "#i-grid",
    items: [
      { icon: "#i-sun", title: "Light, dark, system", desc: "Every colour is a token; the theme follows the OS unless you choose one." },
      { icon: "#i-sparkles", title: "Quick presets", desc: "Midnight, ocean, paper and sunset set theme and accent in one click." },
      { icon: "#i-palette", title: "Five accents + custom", desc: "Violet, blue, teal, amber, rose -- or any colour you pick." },
      { icon: "#i-radius", title: "Corners and fonts", desc: "Rounded, soft or sharp corners; interface or monospace; 85-120 % text size." },
      { icon: "#i-layers", title: "Density and transparency", desc: "Comfortable or compact layout, frosted glass on or off." },
      { icon: "#i-zap", title: "Silent reload", desc: "Data updates in place -- no flicker, no entrance animations, no layout jump." },
      { icon: "#i-keyboard", title: "Command palette", desc: "Ctrl K or / to jump anywhere and run actions." },
      { icon: "#i-code", title: "Keyboard shortcuts", desc: "1-7 views, T theme, P pipeline, S step, [ sidebar, M motion." },
      { icon: "#i-play", title: "Live simulator", desc: "Start, pause, step and reset, replaying the fallback at six speeds." },
      { icon: "#i-database", title: "Full real sample", desc: "All 11 011 saved real records are replayed, not a trimmed subset." },
      { icon: "#i-gauge", title: "Measured throughput", desc: "The instant run prints how long it took and the records per second." },
      { icon: "#i-sliders", title: "Rules playground", desc: "Type oldlen and newlen and see instantly which rule fires and why." },
      { icon: "#i-clock", title: "Configurable window size", desc: "1, 5 or 15-minute tumbling windows for the demo tables." },
      { icon: "#i-filter", title: "Configurable threshold", desc: "Move the big-deletion cutoff from 1 000 to 20 000 B and watch the demo re-classify." },
      { icon: "#i-sort", title: "Threshold sensitivity", desc: "See how many records each threshold would keep, to justify the choice." },
      { icon: "#i-clock", title: "UTC clock", desc: "A 24-hour or 12-hour UTC clock in the topbar." },
      { icon: "#i-alert", title: "Alerts explorer", desc: "Search, filter by reason, sort any direction and open every alert in a details dialog." },
      { icon: "#i-download", title: "Export", desc: "Alerts as JSON or CSV; settings or a full backup; import them back." },
      { icon: "#i-save", title: "Remember last session", desc: "Reopen the page and the demo resumes exactly where it stopped." },
      { icon: "#i-eye", title: "Console autoscroll", desc: "Follow the newest line while streaming -- or freeze the view." },
      { icon: "#i-volume", title: "Sound with volume", desc: "A tiny click on kept alerts, with its own volume slider." },
      { icon: "#i-mobile", title: "Mobile ready", desc: "The sidebar becomes a drawer and a bottom nav appears below 960 px." },
      { icon: "#i-info", title: "Diagnostics", desc: "Version, storage used, demo records, alerts, theme and speed, one copy button." },
      { icon: "#i-download", title: "Installable", desc: "Install the control room as an app from the browser (PWA manifest + offline cache)." },
      { icon: "#i-star", title: "Pinned alerts", desc: "Star any alert to keep it, filter to pinned only, and it survives a reload." },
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

function renderFeatures(query = "") {
  const q = query.trim().toLowerCase();
  const host = $("#feature-groups");
  host.replaceChildren();
  let shown = 0;
  let total = 0;
  for (const group of FEATURES) {
    total += group.items.length;
    const items = group.items.filter(
      (item) => !q || `${item.title} ${item.desc}`.toLowerCase().includes(q));
    shown += items.length;
    if (!items.length) continue;
    const card = document.createElement("article");
    card.className = "card feature-card";
    const head = document.createElement("div");
    head.className = "card-head";
    const h2 = document.createElement("h2");
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", "icon");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", group.icon);
    icon.appendChild(use);
    const iconWrap = document.createElement("span");
    iconWrap.className = "feature-icon";
    iconWrap.appendChild(icon);
    h2.append(iconWrap, document.createTextNode(group.title));
    const count = document.createElement("span");
    count.className = "chip";
    count.textContent = `${items.length} items`;
    head.append(h2, count);
    card.appendChild(head);
    for (const item of items) {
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
      const small = document.createElement("small");
      small.textContent = item.desc;
      body.append(strong, small);
      row.append(check, body);
      card.appendChild(row);
    }
    host.appendChild(card);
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
    label: `Go to ${VIEW_LABEL[view]}`, hint: String(index + 1), icon: ["#i-home", "#i-activity", "#i-alert", "#i-sliders", "#i-grid", "#i-user", "#i-book"][index],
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
    `| Keep rate | ${rate}% |`,
    `| Bytes removed | ${humanBytes(demo.bytes)} |`, "");
  push("## Windows", "", "| Window (UTC) | Alerts | Removed | Pages | Top page |", "|---|---|---|---|---|");
  const windows = Array.from(demo.windows.values()).sort((a, b) => a.start.localeCompare(b.start));
  if (!windows.length) push("| - | 0 | 0 B | 0 | - |");
  for (const win of windows) {
    const top = Array.from(win.pages.entries()).sort((a, b) => b[1].bytes - a[1].bytes)[0];
    push(`| ${windowLabel(win.start)} | ${win.alerts} | ${humanBytes(win.bytes)} | ${win.pages.size} | ${mdCell(top ? top[0] : "-")} |`);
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
  settings = { ...DEFAULTS };
  applySettings();
  applyThreshold();
  applyWindowSize();
  syncControls();
  resetDemo();
  toast("Local data cleared");
}

function clearAlerts() {
  if (!demo.alerts.length) { toast("No alerts to clear"); return; }
  if (!confirmAction("Clear all collected alerts?")) return;
  demo.alerts = [];
  demo.kept = 0;
  demo.bytes = 0;
  demo.reasons = { "big-deletion": 0, "page-blanked": 0, "mass-removal": 0, "custom": 0 };
  demo.windows = new Map();
  renderAll();
  saveSession();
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
   Install prompt
   -------------------------------------------------------------------------- */
let installPrompt = null;

/* --------------------------------------------------------------------------
   Events
   -------------------------------------------------------------------------- */
function bindEvents() {
  // navigation
  for (const link of $$(".nav-link[data-view]")) {
    link.addEventListener("click", (event) => { event.preventDefault(); showView(link.dataset.view); });
  }
  for (const link of $$(".bottom-link")) {
    link.addEventListener("click", () => showView(link.dataset.view));
  }
  for (const button of $$("[data-goto]")) {
    button.addEventListener("click", () => showView(button.dataset.goto));
  }
  $("#drawer-close").addEventListener("click", closeDrawer);
  $("#menu-btn").addEventListener("click", () => $("#sidebar").classList.contains("open") ? closeDrawer() : openDrawer());
  $("#overlay").addEventListener("click", closeDrawer);

  // theme
  $("#theme-toggle").addEventListener("click", toggleTheme);
  $("#sidebar-theme").addEventListener("click", toggleTheme);
  $("#avatar-btn").addEventListener("click", () => showView("account"));
  darkQuery.addEventListener("change", () => { if (settings.theme === "system") { applySettings(); renderDiagnostics(); } });
  for (const seg of $$("#theme-seg .seg")) {
    seg.addEventListener("click", () => setTheme(seg.dataset.theme));
  }
  for (const preset of $$("#theme-presets .preset")) {
    preset.addEventListener("click", () => {
      const map = {
        midnight: { theme: "dark", accent: "violet" },
        ocean: { theme: "dark", accent: "blue" },
        paper: { theme: "light", accent: "teal" },
        sunset: { theme: "light", accent: "amber" },
      };
      const choice = map[preset.dataset.preset];
      if (!choice) return;
      settings.theme = choice.theme;
      settings.accent = choice.accent;
      saveSettings();
      applySettings();
      syncControls();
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
  for (const seg of $$("#contrast-seg .seg")) {
    seg.addEventListener("click", () => { settings.contrast = seg.dataset.contrast; saveSettings(); applySettings(); syncControls(); });
  }
  for (const seg of $$("#sidebar-seg .seg")) {
    seg.addEventListener("click", () => { settings.sidebarCollapsed = seg.dataset.sidebar === "collapsed"; saveSettings(); applySettings(); syncControls(); });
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
  $("#alert-page-size").addEventListener("change", renderAlerts);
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
    const { title, reason, oldlen, newlen, removed, timestamp, window } = dialogAlert;
    await copyText(JSON.stringify({ title, reason, oldlen, newlen, removed_bytes: removed, timestamp, window }, null, 2));
    toast("Alert JSON copied");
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
    else if (/^[1-7]$/.test(key)) showView(VIEWS[Number(key) - 1]);
  });

  window.addEventListener("resize", () => { if (window.innerWidth > 960) closeDrawer(); }, { passive: true });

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
  renderAll();
  updateDemoControls();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    });
  }
}

if (typeof document !== "undefined") init();

/* Node exports -- the tests compare these rules with spark/wiki_deletions_lib.py. */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { classify, windowStart, humanBytes, toInt, RULES };
}
