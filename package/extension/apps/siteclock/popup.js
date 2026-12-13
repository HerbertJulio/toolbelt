"use strict";
// SiteClock popup: today's time per site and the focus session, the last 7 days, limits and distracting sites, settings.
HubI18n.watch(document);
const $ = s => document.querySelector(s);
const TABS = ["today", "week", "limits", "settings"];
const PRESETS = ["youtube.com", "instagram.com", "tiktok.com", "x.com", "facebook.com", "reddit.com", "netflix.com", "twitch.tv", "kwai.com"];
const QUICK_LIMITS = [15, 30, 60, 120], FOCUS_PRESETS = [25, 50, 90];
let data = null, tabHost = "", selectedDay = "", limitOpen = false, customOpen = false, customValue = "45", focusRefs = null, noteTimer = 0;

// ---------- Helpers ----------
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
// Site names and text already in the user's locale (dates, the countdown): never translated.
function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
function button(cls, text, fn, key) {
  const b = el("button", cls, text);
  b.type = "button";
  if (key) b.dataset.key = key;
  b.addEventListener("click", fn);
  return b;
}
function svg(paths, size) {
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":2,
    "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) s.setAttribute(k, v);
  for (const d of paths) { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); s.append(p); }
  return s;
}
const CROSS = "M6 6l12 12M18 6 6 18", PLUS = "M12 5v14M5 12h14";
const nf = n => new Intl.NumberFormat(HubI18n.locale()).format(n);
const pad = n => String(n).padStart(2, "0");
const sum = day => Object.values(day || {}).reduce((a, b) => a + b, 0);
// English text ("1 h 25 min", "25 min", "less than 1 min", "0 min"); the page translation shows it in the interface language.
function duration(seconds) {
  const total = Math.floor((seconds || 0) / 60);
  if (total < 1) return seconds > 0 ? "less than 1 min" : `${nf(0)} min`;
  const h = Math.floor(total / 60), m = total % 60;
  if (!h) return `${nf(m)} min`;
  return m ? `${nf(h)} h ${nf(m)} min` : `${nf(h)} h`;
}
const durationNow = seconds => HubI18n.t(duration(seconds)); // for attributes built in code
const dateOf = key => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const hostKey = h => String(h || "").trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
const covers = (rule, host) => host === rule || host.endsWith("." + rule);
// Same rules as the service worker: "https://www.Site.com/page" -> "site.com"; "" when it is not a site name.
function cleanHost(input) {
  let s = String(input ?? "").trim().toLowerCase();
  if (!s) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = "http://" + s;
  let h = "";
  try { h = hostKey(new URL(s).hostname); } catch { return ""; }
  const ok = h.length <= 253 && /^[a-z0-9.-]+$/.test(h) && h.split(".").every(l => l && l.length <= 63 && !l.startsWith("-") && !l.endsWith("-"));
  return ok && (h.includes(".") || h === "localhost") ? h : "";
}
function note(text, kind = "") {
  clearTimeout(noteTimer);
  const n = $("#note");
  n.textContent = text || "";
  n.className = kind;
  if (text && kind !== "bad") noteTimer = setTimeout(() => { n.textContent = ""; }, 5000);
}
async function msg(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({op:"siteclock." + op, tab:tabHost, ...extra});
  if (!r?.ok) throw Error(r?.error || "SiteClock did not respond. Close this popup and open it again.");
  return r.data;
}
// Runs a command that answers with a fresh summary.
async function act(op, extra, done) {
  try {
    data = await msg(op, extra);
    render();
    if (done) note(done);
    return true;
  } catch (e) { note(e.message, "bad"); return false; }
}
async function refresh(quiet) {
  try { data = await msg("summary"); render(quiet); }
  catch (e) { if (!quiet) note(e.message, "bad"); }
}

// ---------- Tabs ----------
function show(name, focus) {
  for (const t of TABS) {
    const tab = $("#tab-" + t), on = t === name;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    $("#view-" + t).hidden = !on;
  }
  if (focus) $("#tab-" + name).focus();
}
for (const t of TABS) {
  const tab = $("#tab-" + t);
  tab.addEventListener("click", () => show(t));
  tab.addEventListener("keydown", e => {
    const i = TABS.indexOf(t), next = {ArrowRight:i + 1, ArrowLeft:i - 1, Home:0, End:TABS.length - 1}[e.key];
    if (next == null) return;
    e.preventDefault();
    show(TABS[(next + TABS.length) % TABS.length], true);
  });
}

// ---------- Rendering ----------
// Rebuilt parts keep keyboard focus on the same control.
function render(quiet = false) {
  if (!data) return;
  const key = document.activeElement?.dataset?.key;
  renderToday();
  renderWeek();
  if (!quiet || !$("#view-limits").contains(document.activeElement)) renderLimits();
  if (!quiet) renderSettings();
  if (key) document.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
}

function barRow(label, seconds, peak, other) {
  const li = el("li", other ? "other" : null), bar = el("span", "bar"), fill = el("i");
  fill.style.width = Math.min(100, Math.max(1, Math.round(seconds / peak * 100))) + "%";
  bar.append(fill);
  li.append(other ? el("span", "host", label) : verbatim("span", "host", label), el("span", "time", duration(seconds)), bar);
  return li;
}
// Top sites with a bar each; the rest goes into one "Other" row.
function renderBars(list, entries, max, withOther = true) {
  const peak = entries[0]?.[1] || 1, rows = entries.slice(0, max).map(([h, s]) => barRow(h, s, peak, false)), rest = entries.slice(max);
  if (withOther && rest.length) {
    rows.push(barRow(rest.length === 1 ? "Other (1 site)" : `Other (${nf(rest.length)} sites)`, rest.reduce((a, [, s]) => a + s, 0), peak, true));
  }
  list.replaceChildren(...rows);
}
const sorted = day => Object.entries(day || {}).sort((a, b) => b[1] - a[1]);

// ---------- Today ----------
function renderToday() {
  const entries = sorted(data.days[data.today]);
  $("#total").textContent = duration(sum(data.days[data.today]));
  $("#paused").hidden = data.prefs.tracking;
  renderCurrent();
  renderFocus();
  renderBars($("#top"), entries, 10);
  $("#empty").hidden = entries.length > 0 || !data.prefs.tracking;
}

function renderCurrent() {
  const box = $("#current"), c = data.current;
  box.hidden = !c;
  if (!c) return;
  const row = el("div", "row");
  row.append(verbatim("span", "host", c.host), el("span", "time", c.ignored ? "Not tracked" : duration(c.seconds)));
  const parts = [row];
  if (c.ignored) {
    const rule = data.prefs.ignore.find(r => covers(r, c.host));
    parts.push(el("p", "state", "SiteClock does not count time on this site."));
    const btns = el("div", "btns");
    btns.append(button("pill", "Track this site", () => void act("prefs", {value:{ignore:data.prefs.ignore.filter(r => r !== rule)}},
      "SiteClock counts time on this site again."), "track-site"));
    parts.push(btns);
    box.replaceChildren(...parts);
    return;
  }
  if (c.limit) {
    const used = Math.floor(c.used / 60), progress = el("div", "progress" + (c.used >= c.limit * 60 ? " over" : "")), fill = el("i");
    fill.style.width = Math.min(100, c.used / (c.limit * 60) * 100) + "%";
    progress.append(fill);
    parts.push(progress, el("p", "state", c.ignoredToday ? "Limit ignored for today." : `${nf(used)} of ${nf(c.limit)} min used today`));
  }
  const btns = el("div", "btns");
  const toggle = button("pill", c.limit ? "Change limit" : "Limit this site", () => { limitOpen = !limitOpen; renderCurrent(); }, "limit-toggle");
  toggle.setAttribute("aria-expanded", String(limitOpen));
  btns.append(toggle, button("pill quiet", "Don't track this site", () => void act("prefs", {value:{ignore:[...data.prefs.ignore, c.host]}},
    "SiteClock no longer counts time on this site. Its recorded time was deleted."), "ignore-site"));
  parts.push(btns);
  if (limitOpen) {
    const quick = el("div", "btns");
    quick.setAttribute("role", "group");
    quick.setAttribute("aria-label", "Daily limit");
    for (const min of QUICK_LIMITS) {
      const b = button("pill", `${nf(min)} min`, async () => {
        if (await act("limits.set", {host:c.host, minutes:min}, `Limit saved: ${min} min a day.`)) { limitOpen = false; renderCurrent(); }
      }, "quick-" + min);
      b.setAttribute("aria-pressed", String(c.limitHost === c.host && c.limit === min));
      quick.append(b);
    }
    if (c.limitHost === c.host) {
      quick.append(button("pill quiet", "Remove limit", async () => {
        if (await act("limits.remove", {host:c.host}, "Limit removed.")) { limitOpen = false; renderCurrent(); }
      }, "quick-remove"));
    }
    parts.push(quick);
  }
  box.replaceChildren(...parts);
}

function clockText(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return (h ? h + ":" + pad(m) : String(m)) + ":" + pad(s % 60);
}
function renderFocus() {
  const box = $("#focus"), f = data.focus, now = Date.now(), n = data.distracting.length;
  const head = el("div", "row");
  head.append(el("h3", null, "Focus session"));
  focusRefs = null;
  if (f && f.until > now) {
    const time = new Intl.DateTimeFormat(HubI18n.locale(), {timeStyle:"short"}).format(f.until);
    head.append(el("span", "stats", `Ends at ${time}`));
    const countdown = verbatim("div", "countdown", clockText(f.until - now)), progress = el("div", "progress"), fill = el("i");
    countdown.setAttribute("role", "timer");
    progress.append(fill);
    focusRefs = {countdown, fill, f};
    tickClock();
    const meta = el("p", "meta", n === 1 ? "Holding back 1 distracting site." : `Holding back ${nf(n)} distracting sites.`);
    const btns = el("div", "btns");
    btns.append(button("secondary", "End session", () => void act("focus.stop", {}, "Session ended."), "focus-end"));
    box.replaceChildren(head, countdown, progress, meta, btns);
    return;
  }
  const done = data.sessions.filter(s => s.completed);
  if (done.length) {
    const minutes = done.reduce((a, s) => a + s.minutes, 0) * 60;
    head.append(el("span", "stats", done.length === 1 ? `This week: 1 session, ${duration(minutes)}` : `This week: ${nf(done.length)} sessions, ${duration(minutes)}`));
  }
  const info = el("p", "meta", n ? (n === 1 ? "Holds back 1 distracting site while it runs. " : `Holds back ${nf(n)} distracting sites while it runs. `)
    : "No distracting sites yet. ");
  info.append(button("link", n ? "Edit list" : "Choose sites", () => show("limits", true), "focus-list"));
  const starts = el("div", "starts");
  for (const min of FOCUS_PRESETS) starts.append(button(null, `${nf(min)} min`, () => void act("focus.start", {minutes:min}), "focus-" + min));
  const custom = button(null, "Custom", () => { customOpen = !customOpen; renderFocus(); $("#focus-minutes")?.focus(); }, "focus-custom");
  custom.setAttribute("aria-expanded", String(customOpen));
  starts.append(custom);
  const parts = [head, info, starts];
  if (customOpen) {
    const form = el("form", "custom"), wrap = el("span", "minutes"), input = el("input");
    Object.assign(input, {id:"focus-minutes", type:"number", min:5, max:180, step:1, value:customValue});
    input.setAttribute("aria-label", "Session length in minutes");
    input.addEventListener("input", () => { customValue = input.value; });
    wrap.append(input, el("span", null, "min"));
    const start = el("button", "primary", "Start session");
    start.type = "submit";
    form.append(wrap, start);
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const min = Math.round(Number(input.value));
      if (!(min >= 5 && min <= 180)) { note("Choose a session between 5 and 180 minutes.", "bad"); input.focus(); return; }
      if (await act("focus.start", {minutes:min})) customOpen = false;
    });
    parts.push(form);
  }
  box.replaceChildren(...parts);
}
// Updates only the countdown every second (the rest of the card keeps focus and state).
function tickClock() {
  const r = focusRefs;
  if (!r) return;
  const left = r.f.until - Date.now();
  if (left <= 0) { focusRefs = null; void refresh(); return; }
  r.countdown.textContent = clockText(left);
  r.fill.style.width = Math.min(100, (1 - left / (r.f.minutes * 60000)) * 100) + "%";
}

// ---------- Week ----------
function renderWeek() {
  const keys = Object.keys(data.days).sort(), totals = keys.map(d => sum(data.days[d]));
  if (!keys.includes(selectedDay)) selectedDay = data.today;
  const peak = Math.max(...totals, 600), withData = totals.filter(t => t > 0);
  $("#avg").textContent = duration(withData.length ? withData.reduce((a, b) => a + b, 0) / withData.length : 0);
  const weekday = new Intl.DateTimeFormat(HubI18n.locale(), {weekday:"short"});
  const long = new Intl.DateTimeFormat(HubI18n.locale(), {weekday:"long", day:"numeric", month:"short"});
  $("#chart").replaceChildren(...keys.map((d, i) => {
    const b = button("day", null, () => { selectedDay = d; renderWeek(); }, "day-" + d), col = el("span", "col"), fill = el("span", "fill");
    if (d === data.today) b.classList.add("today");
    if (!totals[i]) b.classList.add("empty-day");
    b.setAttribute("aria-pressed", String(d === selectedDay));
    b.setAttribute("aria-label", long.format(dateOf(d)) + ": " + durationNow(totals[i]));
    b.translate = false;
    fill.style.height = Math.max(2, Math.round(totals[i] / peak * 100)) + "%";
    col.append(fill);
    b.append(col, el("span", "name", weekday.format(dateOf(d)).replace(/\.$/, "")));
    return b;
  }));
  const day = sorted(data.days[selectedDay]);
  $("#day-title").textContent = selectedDay === data.today ? HubI18n.t("Today") + " · " + long.format(dateOf(selectedDay)) : long.format(dateOf(selectedDay));
  $("#day-total").textContent = day.length ? duration(sum(data.days[selectedDay])) : "";
  renderBars($("#day-top"), day, 10);
  $("#day-empty").hidden = day.length > 0;
  const week = {};
  for (const d of keys) for (const [h, s] of Object.entries(data.days[d])) week[h] = (week[h] || 0) + s;
  const top = sorted(week);
  renderBars($("#week-top"), top, 5, false);
  $("#week-empty").hidden = top.length > 0;
}

// ---------- Limits and distracting sites ----------
function renderLimits() {
  const rules = Object.keys(data.limits).sort();
  $("#limits").replaceChildren(...rules.map(host => {
    const li = el("li", "limit"), limit = data.limits[host], used = data.usage[host] || 0;
    const wrap = el("label", "minutes"), input = el("input"), remove = button("remove", null, () => void act("limits.remove", {host}, "Limit removed."), "lim-rm-" + host);
    Object.assign(input, {type:"number", min:1, max:1440, step:1, value:limit});
    input.dataset.key = "lim-min-" + host;
    input.setAttribute("aria-label", `Minutes per day on ${host}`);
    input.addEventListener("change", () => {
      const min = Math.round(Number(input.value));
      if (!(min >= 1 && min <= 1440)) { input.value = limit; note("Choose a limit between 1 and 1440 minutes.", "bad"); return; }
      void act("limits.set", {host, minutes:min}, "Limit saved.");
    });
    wrap.append(input, el("span", null, "min"));
    remove.title = "Remove limit";
    remove.setAttribute("aria-label", `Remove the limit on ${host}`);
    remove.append(svg([CROSS], 15));
    const progress = el("div", "progress" + (used >= limit * 60 ? " over" : "")), fill = el("i");
    fill.style.width = Math.min(100, used / (limit * 60) * 100) + "%";
    progress.append(fill);
    li.append(verbatim("span", "host", host), wrap, remove, el("span", "used", `${nf(Math.floor(used / 60))} of ${nf(limit)} min used today`), progress);
    return li;
  }));
  $("#limits-empty").hidden = rules.length > 0;

  const list = data.distracting;
  $("#distracting").replaceChildren(...list.map(host => {
    const li = el("li", "chip"), remove = button(null, null, () => void act("distracting.set", {list:list.filter(h => h !== host)}), "dis-rm-" + host);
    li.translate = false;
    remove.title = HubI18n.t("Remove");
    remove.setAttribute("aria-label", HubI18n.t("Remove {host}", {host}));
    remove.append(svg([CROSS], 12));
    li.append(el("span", null, host), remove);
    return li;
  }));
  $("#distracting-empty").hidden = list.length > 0;
  const free = PRESETS.filter(h => !list.includes(h));
  $("#presets-box").hidden = !free.length;
  $("#presets").replaceChildren(...free.map(host => {
    const b = button("chip-add", null, () => void act("distracting.set", {list:[...list, host]}), "dis-add-" + host);
    b.setAttribute("aria-label", HubI18n.t("Add {host}", {host}));
    b.append(svg([PLUS], 12), verbatim("span", null, host));
    return b;
  }));
}

function addForm(form, input, add) {
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const host = cleanHost(input.value);
    input.setAttribute("aria-invalid", String(!host));
    if (!host) { note("Enter a site name like example.com.", "bad"); input.focus(); return; }
    if (await add(host)) { input.value = ""; input.removeAttribute("aria-invalid"); }
  });
  input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
}
addForm($("#add-limit"), $("#limit-host"), host => {
  const min = Math.round(Number($("#limit-min").value));
  if (!(min >= 1 && min <= 1440)) { note("Choose a limit between 1 and 1440 minutes.", "bad"); $("#limit-min").focus(); return false; }
  return act("limits.set", {host, minutes:min}, "Limit saved.");
});
addForm($("#add-distracting"), $("#distracting-host"), host => data.distracting.includes(host) ? true
  : act("distracting.set", {list:[...data.distracting, host]}));
addForm($("#add-ignore"), $("#ignore-host"), host => data.prefs.ignore.includes(host) ? true
  : act("prefs", {value:{ignore:[...data.prefs.ignore, host]}}, "SiteClock no longer counts time on this site. Its recorded time was deleted."));

// ---------- Settings ----------
function renderSettings() {
  $("#tracking").checked = data.prefs.tracking;
  $("#keep").value = String(data.prefs.keepDays);
  const list = data.prefs.ignore;
  $("#ignore").replaceChildren(...list.map(host => {
    const li = el("li", "entry"), remove = button("remove", null, () => void act("prefs", {value:{ignore:list.filter(h => h !== host)}}), "ign-rm-" + host);
    remove.title = "Track this site again";
    remove.setAttribute("aria-label", `Track ${host} again`);
    remove.append(svg([CROSS], 15));
    li.append(verbatim("span", "host", host), remove);
    return li;
  }));
}
$("#tracking").addEventListener("change", async e => {
  const on = e.target.checked;
  if (!await act("prefs", {value:{tracking:on}}, on ? "Tracking is on." : "Tracking is paused.")) e.target.checked = !on;
});
$("#resume").addEventListener("click", () => void act("prefs", {value:{tracking:true}}, "Tracking is on."));
$("#keep").addEventListener("change", e => void act("prefs", {value:{keepDays:Number(e.target.value)}}, "Saved."));
function confirmClear(open) {
  $("#clear-row").hidden = open;
  $("#clear-confirm").hidden = !open;
  (open ? $("#clear-no") : $("#clear")).focus();
}
$("#clear").addEventListener("click", () => confirmClear(true));
$("#clear-no").addEventListener("click", () => confirmClear(false));
$("#clear-yes").addEventListener("click", async () => {
  if (await act("clear", {}, "All time data was deleted.")) confirmClear(false);
});

// ---------- Start ----------
async function init() {
  await HubI18n.ready;
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true}).catch(() => []);
  try { const u = new URL(tab?.url || ""); if (/^https?:$/.test(u.protocol)) tabHost = hostKey(u.hostname); } catch {}
  await refresh();
  setInterval(() => void refresh(true), 20000);
  setInterval(tickClock, 1000);
}
// Dates, weekdays and the countdown follow the interface language.
HubI18n.onChange(() => render());
void init();
