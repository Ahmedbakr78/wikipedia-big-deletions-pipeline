/* ==========================================================================
   Wiki Deletions Control Room -- app.js
   No frameworks, no network, no trackers. Everything below is local.
   ========================================================================== */
"use strict";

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

/* --------------------------------------------------------------------------
   Storage + settings
   -------------------------------------------------------------------------- */
const SETTINGS_KEY = "wiki-deletions.settings.v1";

const DEFAULTS = {
  theme: "system",            // light | dark | system
  accent: "violet",           // violet | blue | teal | amber | rose
  density: "comfortable",     // comfortable | compact
  fontScale: 100,             // 85 .. 120
  motion: true,
  silentReload: true,
  notifications: false,
  sound: false,
  digest: true,
  autoStart: false,
  speed: 600,
  consoleLimit: 300,
  threshold: 5000,          // big-deletion cutoff in bytes
  sidebarCollapsed: false,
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
  root.dataset.motion = settings.motion ? "full" : "reduced";
  root.dataset.sidebar = settings.sidebarCollapsed ? "collapsed" : "expanded";
  root.style.setProperty("--font-scale", String(settings.fontScale / 100));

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
};

function classify(record, threshold = RULES.threshold) {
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
  reasons: { "big-deletion": 0, "page-blanked": 0, "mass-removal": 0 },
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
  consoleEl.scrollTop = consoleEl.scrollHeight;
}

function renderStats() {
  $("#live-seen").textContent = fmtInt(demo.seen);
  $("#live-kept").textContent = fmtInt(demo.kept);
  $("#live-dropped").textContent = fmtInt(demo.dropped);
  $("#live-bytes").textContent = humanBytes(demo.bytes);

  const total = demo.kept + demo.dropped;
  const pct = total ? Math.round((demo.kept / total) * 100) : 0;
  $("#donut").style.setProperty("--kept", String(pct));
  $("#donut-kept").textContent = fmtInt(demo.kept);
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
    for (const [text, cls] of [
      [windowLabel(win.start), ""],
      [fmtInt(win.alerts), "num"],
      [humanBytes(win.bytes), "num"],
      [fmtInt(win.pages.size), "num"],
      [top ? top[0] : "-", ""],
    ]) {
      const td = document.createElement("td");
      if (cls) td.className = cls;
      td.textContent = text;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

function alertMatches(alert) {
  const query = $("#alert-search").value.trim().toLowerCase();
  const reason = $("#reason-filter .seg.active")?.dataset.reason || "all";
  if (reason !== "all" && alert.reason !== reason) return false;
  return !query || alert.title.toLowerCase().includes(query);
}

function renderAlerts() {
  const sort = $("#alert-sort").value;
  const rows = demo.alerts.filter(alertMatches).slice();
  if (sort === "bytes") rows.sort((a, b) => b.removed - a.removed);
  else if (sort === "title") rows.sort((a, b) => a.title.localeCompare(b.title));
  else rows.reverse();

  const tbody = $("#alert-table tbody");
  tbody.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    const td = document.createElement("td");
    td.colSpan = 5;
    td.textContent = demo.alerts.length ? "No alert matches the filter." : "No alerts yet. Run the live pipeline first.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }
  for (const alert of rows) {
    const tr = document.createElement("tr");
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
        chip.textContent = REASON_LABEL[alert.reason] || alert.reason;
        td.appendChild(chip);
      } else {
        td.textContent = text;
      }
      tr.appendChild(td);
    }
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
    chip.textContent = REASON_LABEL[alert.reason];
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
  demo.running = true;
  clearInterval(demo.timer);
  demo.timer = setInterval(tick, Number(settings.speed) || 600);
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
  renderAll();
  if (decision.keep && settings.sound) playClick();
}

function stepDemo() {
  if (demo.index >= demo.records.length) return;
  const record = demo.records[demo.index];
  demo.index += 1;
  const decision = addRecord(record);
  appendConsole(record, decision);
  renderAll();
  updateDemoControls();
}

function resetDemo() {
  pauseDemo();
  demo.index = 0;
  demo.seen = 0;
  demo.kept = 0;
  demo.dropped = 0;
  demo.bytes = 0;
  demo.alerts = [];
  demo.reasons = { "big-deletion": 0, "page-blanked": 0, "mass-removal": 0 };
  demo.windows = new Map();
  consoleEl.replaceChildren();
  const welcome = document.createElement("p");
  welcome.className = "console-line dim";
  welcome.textContent = "Pipeline reset. Press Start to stream the fallback records.";
  consoleEl.appendChild(welcome);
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
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.03, audioCtx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.08);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.09);
  } catch { /* audio is a nice-to-have */ }
}

/* --------------------------------------------------------------------------
   Views + drawer
   -------------------------------------------------------------------------- */
const VIEWS = ["overview", "pipeline", "alerts", "features", "account", "docs"];
const VIEW_LABEL = { overview: "Overview", pipeline: "Live pipeline", alerts: "Alerts", features: "Features", account: "Account", docs: "Docs" };

function showView(id, { push = true } = {}) {
  if (!VIEWS.includes(id)) id = "overview";
  for (const view of $$(".view")) {
    const active = view.id === `view-${id}`;
    view.hidden = !active;
    view.classList.toggle("active", active);
  }
  for (const link of $$(".nav-link")) link.classList.toggle("active", link.dataset.view === id);
  $("#crumb-current").textContent = VIEW_LABEL[id];
  document.title = `${VIEW_LABEL[id]} · Wiki Deletions Control Room`;
  if (push) history.replaceState(null, "", `#${id}`);
  closeDrawer();
  window.scrollTo({ top: 0, behavior: "instant" });
  if (id === "pipeline" && settings.autoStart && !demo.running && demo.index === 0) startDemo();
}

function openDrawer() {
  $("#sidebar").classList.add("open");
  $("#overlay").hidden = false;
  $("#menu-btn").setAttribute("aria-expanded", "true");
}

function closeDrawer() {
  $("#sidebar").classList.remove("open");
  $("#overlay").hidden = true;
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

function syncControls() {
  // theme segment
  for (const seg of $$("#theme-seg .seg")) seg.classList.toggle("active", seg.dataset.theme === settings.theme);
  // accent
  for (const sw of $$("#accent-swatches .swatch")) sw.classList.toggle("active", sw.dataset.accent === settings.accent);
  // density
  for (const seg of $$("#density-seg .seg")) seg.classList.toggle("active", seg.dataset.density === settings.density);
  // inputs
  $("#font-scale").value = settings.fontScale;
  $("#font-scale-label").textContent = settings.fontScale;
  $("#motion-toggle").checked = settings.motion;
  $("#silent-toggle").checked = settings.silentReload;
  $("#notify-toggle").checked = settings.notifications;
  $("#sound-toggle").checked = settings.sound;
  $("#digest-toggle").checked = settings.digest;
  $("#autostart-toggle").checked = settings.autoStart;
  $("#default-speed").value = String(settings.speed);
  $("#demo-speed").value = String(settings.speed);
  $("#console-limit").value = String(settings.consoleLimit);
  $("#threshold-range").value = String(settings.threshold);
  $("#threshold-label").textContent = fmtInt(settings.threshold);
  updateRuleLabels();
  updatePlayground();
  $("#profile-name").value = settings.displayName;
  $("#profile-role").value = settings.role;
  const initials = (settings.displayName || "?")
    .split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "?";
  $("#profile-avatar").textContent = initials;
  $("#avatar-btn").textContent = initials;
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
      { icon: "#i-sliders", title: "Configurable", desc: "The threshold is a CLI option (--threshold) and a NiFi property." },
      { icon: "#i-clock", title: "Deterministic priority", desc: "big-deletion > page-blanked > mass-removal, in NiFi and Spark alike." },
    ],
  },
  {
    title: "This dashboard", icon: "#i-grid",
    items: [
      { icon: "#i-sun", title: "Light, dark and system themes", desc: "Every colour is a token; the theme follows the OS unless you choose one." },
      { icon: "#i-palette", title: "Five accent colours", desc: "Violet, blue, teal, amber and rose, applied live." },
      { icon: "#i-sliders", title: "Density and font scale", desc: "Compact layout and 85-120 % text size for your screen." },
      { icon: "#i-zap", title: "Silent reload", desc: "Data updates in place -- no flicker, no entrance animations, no layout jump." },
      { icon: "#i-keyboard", title: "Command palette", desc: "Ctrl K or / to jump anywhere and run actions." },
      { icon: "#i-code", title: "Keyboard shortcuts", desc: "1-6 switch views, T toggles theme, P starts the pipeline." },
      { icon: "#i-play", title: "Live simulator", desc: "Start, pause, step, reset and four speeds, replaying the fallback data." },
      { icon: "#i-sliders", title: "Rules playground", desc: "Type oldlen and newlen and see instantly which rule fires and why." },
      { icon: "#i-filter", title: "Configurable threshold", desc: "Move the big-deletion cutoff from 1 000 to 20 000 B and watch the demo re-classify." },
      { icon: "#i-sort", title: "Threshold sensitivity", desc: "See how many records each threshold would keep, to justify the choice." },
      { icon: "#i-chevron", title: "Collapsible sidebar", desc: "Desktop sidebar folds to an icon rail; on mobile it is a drawer." },
      { icon: "#i-window", title: "Per-window charts", desc: "Bytes removed per window as a bar chart plus a summary table." },
      { icon: "#i-alert", title: "Alerts explorer", desc: "Search, filter by reason, sort and inspect every kept record." },
      { icon: "#i-download", title: "Export", desc: "Alerts as JSON or CSV; settings as a backup file; import them back." },
      { icon: "#i-user", title: "Account controls", desc: "Profile, appearance, notifications, behaviour, backup and reset." },
      { icon: "#i-monitor", title: "Mobile ready", desc: "The sidebar becomes a drawer, tables scroll, everything fits a phone." },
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

function renderFeatures() {
  const host = $("#feature-groups");
  host.replaceChildren();
  for (const group of FEATURES) {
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
    count.textContent = `${group.items.length} items`;
    head.append(h2, count);
    card.appendChild(head);
    for (const item of group.items) {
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
}

/* --------------------------------------------------------------------------
   Command palette
   -------------------------------------------------------------------------- */
const COMMANDS = [
  ...VIEWS.map((view, index) => ({
    label: `Go to ${VIEW_LABEL[view]}`, hint: String(index + 1), icon: ["#i-home", "#i-activity", "#i-alert", "#i-grid", "#i-user", "#i-book"][index],
    run: () => showView(view),
  })),
  { label: "Toggle light / dark theme", hint: "T", icon: "#i-sun", run: () => toggleTheme() },
  { label: "Start / pause the live pipeline", hint: "P", icon: "#i-play", run: () => { showView("pipeline"); toggleDemo(); } },
  { label: "Step one record", hint: "S", icon: "#i-step", run: () => { showView("pipeline"); stepDemo(); } },
  { label: "Reset the demo", hint: "Shift R", icon: "#i-reset", run: () => resetDemo() },
  { label: "Export settings", icon: "#i-download", run: () => exportSettings() },
  { label: "Export alerts as JSON", icon: "#i-download", run: () => exportAlerts("json") },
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

function importSettings(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      if (!data || typeof data !== "object") throw new Error("not an object");
      const next = { ...DEFAULTS };
      for (const key of Object.keys(DEFAULTS)) if (key in data) next[key] = data[key];
      settings = next;
      saveSettings();
      applySettings();
      applyThreshold();
      syncControls();
      resetDemo();
      toast("Settings imported");
    } catch {
      toast("That file is not a settings backup");
    }
  };
  reader.readAsText(file);
}

function resetSettings() {
  settings = { ...DEFAULTS };
  saveSettings();
  applySettings();
  applyThreshold();
  syncControls();
  resetDemo();
  toast("Settings reset to defaults");
}

function clearLocalData() {
  if (!window.confirm("Clear settings and the current demo from this browser?")) return;
  storageRemove(SETTINGS_KEY);
  settings = { ...DEFAULTS };
  applySettings();
  applyThreshold();
  syncControls();
  resetDemo();
  toast("Local data cleared");
}

/* --------------------------------------------------------------------------
   Events
   -------------------------------------------------------------------------- */
function bindEvents() {
  // navigation
  for (const link of $$(".nav-link")) {
    link.addEventListener("click", (event) => { event.preventDefault(); showView(link.dataset.view); });
  }
  for (const button of $$("[data-goto]")) {
    button.addEventListener("click", () => showView(button.dataset.goto));
  }
  $("#menu-btn").addEventListener("click", () => $("#sidebar").classList.contains("open") ? closeDrawer() : openDrawer());
  $("#overlay").addEventListener("click", closeDrawer);

  // theme
  $("#theme-toggle").addEventListener("click", toggleTheme);
  $("#sidebar-theme").addEventListener("click", toggleTheme);
  $("#avatar-btn").addEventListener("click", () => showView("account"));
  darkQuery.addEventListener("change", () => { if (settings.theme === "system") { applySettings(); } });

  // demo
  $("#demo-toggle").addEventListener("click", toggleDemo);
  $("#demo-step").addEventListener("click", stepDemo);
  $("#demo-reset").addEventListener("click", resetDemo);
  $("#demo-speed").addEventListener("change", (event) => {
    settings.speed = Number(event.target.value);
    saveSettings();
    $("#default-speed").value = String(settings.speed);
    if (demo.running) { clearInterval(demo.timer); demo.timer = setInterval(tick, settings.speed); }
  });
  $("#console-clear").addEventListener("click", () => consoleEl.replaceChildren());

  // alerts explorer
  $("#alert-search").addEventListener("input", renderAlerts);
  $("#alert-sort").addEventListener("change", renderAlerts);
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

  // appearance
  for (const seg of $$("#theme-seg .seg")) {
    seg.addEventListener("click", () => { settings.theme = seg.dataset.theme; saveSettings(); applySettings(); syncControls(); });
  }
  for (const sw of $$("#accent-swatches .swatch")) {
    sw.addEventListener("click", () => { settings.accent = sw.dataset.accent; saveSettings(); applySettings(); syncControls(); });
  }
  for (const seg of $$("#density-seg .seg")) {
    seg.addEventListener("click", () => { settings.density = seg.dataset.density; saveSettings(); applySettings(); syncControls(); });
  }
  $("#font-scale").addEventListener("input", (event) => {
    settings.fontScale = Number(event.target.value);
    $("#font-scale-label").textContent = settings.fontScale;
    applySettings();
    saveSettings();
  });
  $("#motion-toggle").addEventListener("change", (event) => { settings.motion = event.target.checked; saveSettings(); applySettings(); });
  $("#silent-toggle").addEventListener("change", (event) => { settings.silentReload = event.target.checked; saveSettings(); });
  $("#notify-toggle").addEventListener("change", async (event) => {
    settings.notifications = event.target.checked;
    if (settings.notifications && "Notification" in window && Notification.permission === "default") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { settings.notifications = false; event.target.checked = false; toast("Notifications were not granted"); }
    }
    saveSettings();
  });
  $("#sound-toggle").addEventListener("change", (event) => { settings.sound = event.target.checked; saveSettings(); });
  $("#digest-toggle").addEventListener("change", (event) => { settings.digest = event.target.checked; saveSettings(); });
  $("#autostart-toggle").addEventListener("change", (event) => { settings.autoStart = event.target.checked; saveSettings(); });
  $("#default-speed").addEventListener("change", (event) => { settings.speed = Number(event.target.value); saveSettings(); $("#demo-speed").value = String(settings.speed); });
  $("#console-limit").addEventListener("change", (event) => { settings.consoleLimit = Number(event.target.value); saveSettings(); });

  // threshold + playground
  $("#threshold-range").addEventListener("input", (event) => {
    $("#threshold-label").textContent = fmtInt(Number(event.target.value));
  });
  $("#threshold-range").addEventListener("change", (event) => {
    settings.threshold = Number(event.target.value);
    applyThreshold();
    saveSettings();
    syncControls();
    resetDemo();
    toast(`Alert threshold set to ${fmtInt(settings.threshold)} B`);
  });
  $("#pg-oldlen").addEventListener("input", updatePlayground);
  $("#pg-newlen").addEventListener("input", updatePlayground);
  $("#collapse-btn").addEventListener("click", () => {
    settings.sidebarCollapsed = !settings.sidebarCollapsed;
    saveSettings();
    applySettings();
  });

  // profile
  $("#profile-name").addEventListener("input", (event) => { settings.displayName = event.target.value; saveSettings(); syncControls(); });
  $("#profile-role").addEventListener("input", (event) => { settings.role = event.target.value; saveSettings(); });

  // backup / danger
  $("#settings-export").addEventListener("click", exportSettings);
  $("#settings-import-btn").addEventListener("click", () => $("#settings-import").click());
  $("#settings-import").addEventListener("change", (event) => { const file = event.target.files[0]; if (file) importSettings(file); event.target.value = ""; });
  $("#reset-settings").addEventListener("click", resetSettings);
  $("#clear-data").addEventListener("click", clearLocalData);

  // copy buttons in docs
  for (const button of $$("[data-copy]")) {
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        toast("Copied to clipboard");
      } catch {
        const area = document.createElement("textarea");
        area.value = button.dataset.copy;
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
        toast("Copied to clipboard");
      }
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
    const typing = event.target.matches("input, textarea, select") || event.target.isContentEditable;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); openPalette(); return; }
    if (event.key === "Escape") { closePalette(); closeDrawer(); return; }
    if (typing) return;
    const key = event.key;
    if (key === "/") { event.preventDefault(); openPalette(); }
    else if (key.toLowerCase() === "t") toggleTheme();
    else if (key.toLowerCase() === "p") toggleDemo();
    else if (key.toLowerCase() === "s") stepDemo();
    else if (key === "R") resetDemo();
    else if (key === "?") showView("features");
    else if (/^[1-6]$/.test(key)) showView(VIEWS[Number(key) - 1]);
  });

  window.addEventListener("resize", () => { if (window.innerWidth > 960) closeDrawer(); }, { passive: true });
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */
function init() {
  applySettings();
  applyThreshold();
  syncControls();
  bindEvents();
  renderFeatures();
  renderOverviewStats();
  showView((location.hash || "#overview").slice(1), { push: false });
  renderAll();
  updateDemoControls();
}

if (typeof document !== "undefined") init();

/* Node exports -- the tests compare these rules with spark/wiki_deletions_lib.py. */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { classify, windowStart, humanBytes, toInt, RULES };
}
