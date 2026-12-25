"use strict";
// Toolbelt toolbar popup: the app grid (like Google's app launcher), enabling/disabling apps, and updates.
const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
let state = null, view = "grid", windowId = null, noteTimer = 0, noteText = "";

// Interface language: this page and every app's dictionary (app names, descriptions, messages).
HubI18n.watch(document);
for (const app of HUB_APPS) {
  if (!app.translations) continue;
  const script = document.createElement("script"); script.src = "/" + app.translations; document.head.append(script);
}

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
async function ask(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({op:"hub." + op, ...extra});
  if (!r?.ok) throw Error(r?.error || "Toolbelt did not respond. Close this popup and open it again.");
  return r.data;
}
function note(text, bad = false) {
  clearTimeout(noteTimer);
  const n = $("#note"); noteText = text || ""; n.textContent = noteText; n.className = bad ? "bad" : "";
  // Compare with what was set, not with the screen: the screen shows the translated text.
  if (text && !bad) noteTimer = setTimeout(() => { if (noteText === text) { noteText = ""; n.textContent = ""; } }, 6000);
}
const fail = e => note(e?.message || String(e), true);
function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  const d = Math.round(s / 86400); return d + (d === 1 ? " day ago" : " days ago");
}
function appIcon(app, size) {
  const img = el("img"); img.src = "/" + app.icon; img.alt = ""; img.width = img.height = size; img.decoding = "async";
  return img;
}

// ---------- Open an app ----------
async function open(app) {
  // Save the last app before leaving the page (navigating ends this popup page).
  await Promise.race([ask("prefs", {value:{last:app.id}}).catch(() => {}), new Promise(r => setTimeout(r, 300))]);
  if (app.popup) { location.href = "/" + app.popup; return; }
  if (app.panel) { await ask("openPanel", {id:app.id, windowId}); window.close(); }
}
// "Open the last app directly": reads storage without waiting for the service worker, so the grid never flashes.
async function maybeSkip() {
  if (params.has("grid")) return false;
  const v = await chrome.storage.local.get(["hub/prefs", "hub/apps"]);
  const p = v["hub/prefs"] || {}, enabled = v["hub/apps"] || {};
  const app = HUB_APPS.find(a => a.id === p.last);
  if (p.openLast !== true || !app?.popup) return false;
  if (!(typeof enabled[app.id] === "boolean" ? enabled[app.id] : app.enabledByDefault === true)) return false;
  location.replace("/" + app.popup);
  return true;
}

// ---------- Grid ----------
function tile(app) {
  const li = el("li"), b = el("button", "app"), face = el("span", "tile-icon");
  b.type = "button"; b.title = app.description;
  face.append(appIcon(app, 56)); b.append(face, el("span", "label", app.name));
  b.addEventListener("click", () => open(app).catch(fail));
  li.append(b); return li;
}
function moreTile(count) {
  const li = el("li"), b = el("button", "app more"), face = el("span", "tile-icon");
  b.type = "button"; b.title = count === 1 ? "1 app turned off" : count + " apps turned off";
  face.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  b.append(face, el("span", "label", "More apps"));
  b.addEventListener("click", () => show("manage"));
  li.append(b); return li;
}
const newer = (a, b) => { const x = String(a || "").split(".").map(Number), y = String(b || "").split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false; };
const available = () => state.update?.state === "available" && newer(state.update.available, state.version) ? state.update.available : "";
// Updates that keep failing (no bridge, old bridge, no internet for days) are shown instead of failing in silence.
const updatesBroken = () => { const u = state.update || {}; return !!u.error && (!u.okAt || Date.now() - u.okAt > 36 * 3600e3); };
const INSTALL_HELP = "https://github.com/HerbertJulio/toolbelt#install";
function noticeButton(label, fn) { const b = el("button", null, label); b.type = "button"; b.addEventListener("click", () => Promise.resolve().then(fn).catch(fail)); return b; }
async function installNow() {
  note("Downloading the new version…");
  const r = await ask("checkUpdate", {install:true});
  state = await ask("state");
  if (r.error) note(r.error, true); else if (state.pending) note("Version " + state.pending + " downloaded and verified."); else note("You have the latest version.");
  draw();
}
function drawNotice() {
  const n = $("#notice"); n.replaceChildren(); n.className = "notice";
  const line = el("span");
  if (state.pending) {
    line.append(el("b", null, "Version " + state.pending + " is ready."), " It goes live on its own when no download is running.");
    n.append(line, noticeButton("Use it now", () => ask("reload").then(() => window.close())));
  } else if (state.whatsNew) {
    const w = state.whatsNew, notes = el("span", null, w.notes || "");
    notes.translate = false; // release notes are published in English
    line.append(el("b", null, "Toolbelt was updated to " + w.version + "."), w.notes ? " What's new: " : " ", notes);
    n.append(line, noticeButton("OK", async () => { await ask("whatsNewSeen"); state.whatsNew = null; draw(); }));
  } else if (available()) {
    line.append(el("b", null, "Version " + available() + " is available."), " Automatic updates are off.");
    n.append(line, noticeButton("Install now", installNow));
  } else if (updatesBroken()) {
    n.classList.add("warn");
    const why = el("span", null, " " + state.update.error);
    line.append(el("b", null, "Updates are not arriving."), why);
    n.append(line, noticeButton("How to fix", () => chrome.tabs.create({url:INSTALL_HELP})));
  } else { n.hidden = true; return; }
  n.hidden = false;
}
function drawGrid() {
  const on = state.apps.filter(a => a.enabled), off = state.apps.length - on.length;
  $("#grid").replaceChildren(...on.map(tile), ...(off ? [moreTile(off)] : []));
  $("#empty").hidden = on.length > 0;
  $("#subtitle").textContent = on.length === 1 ? "1 app on" : on.length + " apps on";
  drawNotice();
}

// ---------- Manage ----------
function drawList() {
  $("#app-list").replaceChildren(...state.apps.map(app => {
    const li = el("li", "item"), text = el("div", "text"), name = el("b", null, app.name);
    name.append(el("small", null, "v" + app.version));
    text.append(name, el("span", null, app.description));
    const toggle = el("input"); toggle.type = "checkbox"; toggle.setAttribute("role", "switch"); toggle.checked = app.enabled;
    toggle.setAttribute("aria-label", "Turn on " + app.name);
    toggle.addEventListener("change", async () => {
      const value = toggle.checked; toggle.disabled = true;
      try {
        state = await ask("setEnabled", {id:app.id, enabled:value});
        note(value ? app.name + " turned on." : app.name + " turned off. It leaves open pages and the grid.");
        draw();
      } catch (e) { toggle.checked = !value; fail(e); }
      finally { toggle.disabled = false; }
    });
    li.append(appIcon(app, 40), text, toggle); return li;
  }));
}
function drawUpdates() {
  const u = state.update || {}, s = $("#update-status"), v = state.version;
  $("#auto-update").checked = state.prefs.autoUpdate; $("#open-last").checked = state.prefs.openLast;
  $("#beta-channel").checked = state.prefs.channel === "beta";
  s.className = "status"; s.replaceChildren();
  if (state.pending) s.append(el("b", null, "Version " + state.pending + " downloaded."), " It goes live on its own when no download is running.");
  else if (available()) s.append(el("b", null, "Version " + available() + " is available."), " Checked " + ago(u.checkedAt) + ".");
  else if (u.error) { s.classList.add("bad"); s.textContent = "Could not check for updates: " + u.error; }
  else if (u.state === "updated" && u.available === v) s.append(el("b", null, "Updated to version " + v + "."), " Checked " + ago(u.checkedAt) + ".");
  else if (u.checkedAt) s.append(el("b", null, "Up to date."), " Version " + v + ", checked " + ago(u.checkedAt) + ".");
  else s.textContent = "Version " + v + ". Not checked for updates yet.";
  const showNotes = u.state === "updated" && u.notes && [v, state.pending].includes(u.available);
  $("#release-notes").hidden = !showNotes;
  if (showNotes) {
    const text = el("span", null, "\n" + u.notes); text.translate = false; // release notes are published in English
    $("#release-notes").replaceChildren(el("b", null, "What's new in " + u.available + ":"), text);
  }
  $("#restart").hidden = !state.pending;
  $("#install-now").hidden = !!state.pending || !available();
  drawReport();
  // Checks run with automatic updates off too (they only announce the new version), so the interval always applies.
  $("#update-every").value = String(state.prefs.updateEvery);
  $("#language").value = state.prefs.language;
}
function drawFooter() {
  const f = $("#footer"); f.replaceChildren(el("span", null, "Toolbelt " + state.version));
  if (view === "grid") {
    const m = el("button", null, "Manage apps"); m.type = "button";
    m.addEventListener("click", () => show("manage")); f.append(m);
  }
}
function draw() {
  if (!state) return;
  if (view === "grid") drawGrid(); else { drawList(); drawUpdates(); }
  drawFooter();
}
function show(which) {
  view = which;
  const manage = which === "manage";
  $("#grid-view").hidden = manage; $("#manage-view").hidden = !manage;
  $("#back").hidden = !manage; $("#logo").hidden = manage; $("#open-manage").hidden = manage;
  $("#title").textContent = manage ? "Manage" : "Toolbelt";
  if (manage) $("#subtitle").textContent = "Apps and updates";
  note(""); draw();
}

$("#open-manage").addEventListener("click", () => show("manage"));
$("#back").addEventListener("click", () => show("grid"));
$("#auto-update").addEventListener("change", e => {
  ask("prefs", {value:{autoUpdate:e.target.checked}}).then(p => {
    state.prefs = p; note(p.autoUpdate ? "Automatic updates on." : "Automatic updates off.");
  }, err => { e.target.checked = !e.target.checked; fail(err); });
});
// Back to stable: a test version newer than the latest stable one stays until a newer stable version comes out.
$("#beta-channel").addEventListener("change", e => {
  ask("prefs", {value:{channel:e.target.checked ? "beta" : "stable"}}).then(p => {
    state.prefs = p;
    note(p.channel === "beta" ? "Test versions on. Checking for updates…" : "Back to stable versions. You keep this version until a newer stable one comes out.");
  }, err => { e.target.checked = !e.target.checked; fail(err); });
});
$("#update-every").addEventListener("change", e => {
  const before = String(state.prefs.updateEvery);
  ask("prefs", {value:{updateEvery:Number(e.target.value)}}).then(p => { state.prefs = p; note("Saved."); }, err => { e.target.value = before; fail(err); });
});
// The page switches language by itself: HubI18n follows the stored choice.
$("#language").addEventListener("change", e => {
  const before = state.prefs.language;
  ask("prefs", {value:{language:e.target.value}}).then(p => { state.prefs = p; }, err => { e.target.value = before; fail(err); });
});
$("#open-last").addEventListener("change", e => {
  ask("prefs", {value:{openLast:e.target.checked}}).then(p => { state.prefs = p; }, err => { e.target.checked = !e.target.checked; fail(err); });
});
$("#check-now").addEventListener("click", async () => {
  const b = $("#check-now"); b.disabled = true; b.textContent = "Checking for updates…"; note("");
  try {
    const r = await ask("checkUpdate");
    state = await ask("state");
    if (r.error) note(r.error, true);
    else if (state.pending) note("Version " + state.pending + " downloaded and verified.");
    else note("You have the latest version.");
    draw();
  } catch (e) { fail(e); }
  finally { b.disabled = false; b.textContent = "Check for updates now"; }
});
$("#restart").addEventListener("click", () => ask("reload").then(() => window.close(), fail));
$("#install-now").addEventListener("click", () => installNow().catch(fail));

// ---------- Help: problem report ----------
function drawReport() {
  const n = state.problems || 0;
  $("#report-status").textContent = n === 0 ? "No problems recorded." : n === 1 ? "1 problem recorded." : n + " problems recorded.";
  $("#report-clear").hidden = !n;
}
async function reportText() { return (await ask("report")).text; }
$("#report-save").addEventListener("click", async () => {
  try {
    const text = await reportText(), stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const url = URL.createObjectURL(new Blob([text], {type:"text/plain;charset=utf-8"}));
    const a = el("a"); a.href = url; a.download = "toolbelt-report-" + stamp + ".txt"; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    note("Report saved to your Downloads folder. Send that file.");
  } catch (e) { fail(e); }
});
$("#report-copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(await reportText()); note("Report copied. Paste it in a message."); } catch (e) { fail(e); }
});
$("#report-issue").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(await reportText());
    const body = "What happened, and on which site?\n\n\n<!-- The problem report is already copied: paste it below. -->\n";
    await chrome.tabs.create({url:"https://github.com/HerbertJulio/toolbelt/issues/new?title=" + encodeURIComponent("Problem: ") + "&body=" + encodeURIComponent(body)});
  } catch (e) { fail(e); }
});
$("#report-clear").addEventListener("click", async () => {
  try { await ask("logClear"); state = await ask("state"); draw(); note("List cleared."); } catch (e) { fail(e); }
});

(async () => {
  if (await maybeSkip()) return;
  windowId = (await chrome.windows.getCurrent().catch(() => null))?.id ?? null;
  state = await ask("state");
  show(params.get("view") === "manage" ? "manage" : "grid");
})().catch(fail);
