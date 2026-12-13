"use strict";
// SiteNotes popup: the note of the current tab's site (or page), and every note with search, export and import.
HubI18n.watch(document); // translates every text on this page, including text added later

const S = SiteNotesShared, $ = s => document.querySelector(s);
const COLOR_NAMES = {yellow:"Yellow", green:"Green", blue:"Blue", pink:"Pink"};
const params = new URLSearchParams(location.search);
let tab = null, here = null, all = [], scope = "site", color = "yellow", dirty = false, saveTimer = 0, noteTimer = 0;
const mine = new Set(); // notes created in this popup: switching the scope right after writing moves them
const inPopup = (() => { try { return chrome.extension.getViews({type:"popup"}).includes(window); } catch { return false; } })();

// ---------- Helpers ----------
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
// Site names, paths, note text and dates already in the user's locale: never translated.
function verbatim(tag, cls, text) { const e = el(tag, cls, text); e.translate = false; return e; }
function svg(d, size = 16) {
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
  for (const [k, v] of Object.entries({viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":2,
    "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) s.setAttribute(k, v);
  p.setAttribute("d", d); s.append(p);
  return s;
}
const OPEN = "M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4";
const TRASH = "M5 7h14M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3";
const nf = n => new Intl.NumberFormat(HubI18n.locale()).format(n);
async function send(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({op:"sitenotes." + op, ...extra}).catch(() => null);
  if (!r?.ok) throw Error(r?.error || "SiteNotes did not respond.");
  return r.data;
}
function note(text, kind = "") {
  clearTimeout(noteTimer);
  const n = $("#note");
  n.textContent = text || "";
  n.className = kind;
  if (text && kind !== "bad") noteTimer = setTimeout(() => { n.textContent = ""; }, 6000);
}
// Dates: "3 hours ago" for the last week, then "12 Dec" (Intl gives them in the interface language).
function when(t) {
  const diff = (t - Date.now()) / 1000, locale = HubI18n.locale(), rel = new Intl.RelativeTimeFormat(locale, {numeric:"auto"});
  if (diff > -60) return rel.format(0, "second");
  for (const [unit, size, limit] of [["minute", 60, 3600], ["hour", 3600, 86400], ["day", 86400, 7 * 86400]]) {
    if (-diff < limit) return rel.format(Math.round(diff / size), unit);
  }
  const d = new Date(t), year = d.getFullYear() !== new Date().getFullYear();
  return new Intl.DateTimeFormat(locale, year ? {day:"numeric", month:"short", year:"numeric"} : {day:"numeric", month:"short"}).format(d);
}
// Two clicks to delete: the first one turns the button red for 3 seconds.
const armed = new WeakMap();
function confirmFirst(button, fn) {
  const was = armed.get(button);
  if (was) { clearTimeout(was.timer); was.restore(); fn(); return; }
  const kids = [...button.childNodes], title = button.title;
  const restore = () => { armed.delete(button); button.classList.remove("armed"); button.replaceChildren(...kids); button.title = title; };
  button.classList.add("armed");
  button.replaceChildren(document.createTextNode("Delete?"));
  button.title = "Click again to delete";
  armed.set(button, {restore, timer:setTimeout(restore, 3000)});
}
const merge = n => { all = all.filter(x => x.key !== n.key); all.push(n); all.sort((a, b) => b.updated - a.updated); };
const forget = key => { all = all.filter(x => x.key !== key); };

// ---------- This tab ----------
const current = s => here ? all.find(n => n.key === S.noteKey(s, here)) || null : null;
function status(text, bad = false) { const e = $("#status"); e.textContent = text || ""; e.className = bad ? "status bad" : "status"; }
function counter() {
  const n = $("#text").value.length;
  status(n >= S.MAX_TEXT - 500 ? `${nf(n)} of ${nf(S.MAX_TEXT)} characters` : "");
}
function renderEditor() {
  if (!here) return;
  const n = current(scope), ta = $("#text");
  $("#site").textContent = here.host;
  $("#path").textContent = here.path;
  $("#path").hidden = scope !== "page";
  for (const s of ["site", "page"]) {
    const b = $("#scope-" + s);
    b.setAttribute("aria-checked", String(scope === s));
    b.tabIndex = scope === s ? 0 : -1;
    b.querySelector(".dot").hidden = !current(s);
    b.title = current(s) ? "Has a note" : "";
  }
  // A newer text from the page or another window replaces this one, unless the user has unsaved typing here.
  if (!dirty && ta.value !== (n?.text || "")) {
    const focused = document.activeElement === ta, at = ta.selectionStart;
    ta.value = n?.text || "";
    if (focused) ta.setSelectionRange(Math.min(at, ta.value.length), Math.min(at, ta.value.length));
  }
  if (n && !dirty) color = n.color;
  ta.dataset.color = color;
  // Attributes of a textarea are not translated by HubI18n.watch.
  ta.placeholder = HubI18n.t(scope === "site" ? "Write a note for this site…" : "Write a note for this page…");
  ta.setAttribute("aria-label", HubI18n.t(scope === "site" ? "Note for this site" : "Note for this page"));
  for (const b of $("#colors").children) {
    const on = b.dataset.color === color;
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  $("#delete").hidden = !n;
}
async function save() {
  clearTimeout(saveTimer);
  if (!here || !dirty) return;
  dirty = false;
  const at = scope, existed = !!current(at);
  try {
    const n = await send("save", {url:tab.url, scope:at, text:$("#text").value, color});
    if (n) { merge(n); if (!existed) mine.add(n.key); status("Saved"); setTimeout(() => { if ($("#status").textContent) counter(); }, 2500); }
    else { forget(S.noteKey(at, here)); status(existed ? "Note deleted." : ""); }
    renderEditor(); renderList();
  } catch (e) { dirty = true; status(e.message, true); }
}
async function setScope(next) {
  if (next === scope || !here) return;
  await save();
  const from = current(scope), target = current(next);
  // A note started in this popup goes along when the scope changes; an older note stays where it is.
  if (from && !target && mine.has(from.key)) {
    try {
      const moved = await send("save", {url:tab.url, scope:next, text:from.text, color:from.color});
      await send("remove", {key:from.key});
      forget(from.key); mine.delete(from.key);
      if (moved) { merge(moved); mine.add(moved.key); }
    } catch (e) { status(e.message, true); }
  }
  scope = next;
  color = current(next)?.color || color;
  status("");
  renderEditor(); renderList();
}

function buildEditor() {
  for (const c of S.COLORS) {
    const b = el("button", "swatch");
    b.type = "button"; b.dataset.color = c; b.setAttribute("role", "radio");
    b.style.background = `var(--${c})`;
    b.title = COLOR_NAMES[c]; b.setAttribute("aria-label", COLOR_NAMES[c]);
    b.addEventListener("click", () => {
      color = c;
      if (current(scope) || $("#text").value.trim()) { dirty = true; void save(); }
      renderEditor();
    });
    $("#colors").append(b);
  }
  const ta = $("#text");
  ta.maxLength = S.MAX_TEXT;
  ta.addEventListener("input", () => { dirty = true; counter(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 500); });
  ta.addEventListener("blur", () => void save());
  $("#scope-site").addEventListener("click", () => void setScope("site"));
  $("#scope-page").addEventListener("click", () => void setScope("page"));
  // Arrow keys move inside the two radio groups.
  for (const group of [$(".scope"), $("#colors")]) {
    group.addEventListener("keydown", e => {
      const step = {ArrowLeft:-1, ArrowUp:-1, ArrowRight:1, ArrowDown:1}[e.key];
      if (!step) return;
      e.preventDefault();
      const items = [...group.querySelectorAll("[role=radio]")], i = items.indexOf(document.activeElement);
      const next = items[(i + step + items.length) % items.length];
      next.focus(); next.click();
    });
  }
  $("#delete").addEventListener("click", e => confirmFirst(e.currentTarget, async () => {
    const n = current(scope);
    if (!n) return;
    try {
      await send("remove", {key:n.key});
      forget(n.key); mine.delete(n.key); dirty = false; clearTimeout(saveTimer);
      $("#text").value = "";
      status("Note deleted.");
      renderEditor(); renderList();
    } catch (err) { status(err.message, true); }
  }));
  // The popup can close at any moment: send what is still waiting.
  addEventListener("pagehide", () => void save());
  document.addEventListener("visibilitychange", () => { if (document.hidden) void save(); });
}

// ---------- All notes ----------
function item(n) {
  const li = el("li", "item"), bar = el("span", "bar"), body = el("div", "body"), line = el("div", "head-line");
  bar.dataset.color = n.color;
  line.append(verbatim("span", "host", n.host), n.scope === "page" ? verbatim("span", "path", n.path) : el("span", "path", "Whole site"));
  body.append(line, verbatim("p", "text", n.text), verbatim("span", "meta", when(n.updated)));
  const acts = el("div", "acts"), open = el("button", "act"), del = el("button", "act");
  open.type = del.type = "button";
  open.title = n.scope === "page" ? "Open page" : "Open site";
  open.setAttribute("aria-label", open.title);
  open.append(svg(OPEN));
  open.addEventListener("click", () => { void chrome.tabs.create({url:S.urlOf(n)}); });
  del.title = "Delete note"; del.setAttribute("aria-label", "Delete note");
  del.append(svg(TRASH));
  del.addEventListener("click", () => confirmFirst(del, async () => {
    try {
      await send("remove", {key:n.key});
      forget(n.key); mine.delete(n.key);
      if (here && n.key === S.noteKey(scope, here)) { dirty = false; clearTimeout(saveTimer); $("#text").value = ""; }
      note("Note deleted.");
      renderEditor(); renderList();
    } catch (e) { note(e.message, "bad"); }
  }));
  acts.append(open, del);
  li.append(bar, body, acts);
  return li;
}
function renderList() {
  const q = S.fold($("#search").value.trim());
  const shown = q ? all.filter(n => S.fold(n.host + " " + n.path + " " + n.text).includes(q)) : all;
  $("#count").textContent = !all.length ? "" : all.length === 1 ? "1 note" : `${nf(all.length)} notes`;
  $("#search").hidden = !all.length;
  $("#empty").hidden = all.length > 0;
  $("#nomatch").hidden = !all.length || shown.length > 0;
  $("#export").disabled = !all.length;
  $("#list").replaceChildren(...shown.map(item));
}
$("#search").addEventListener("input", renderList);

// ---------- Export and import ----------
$("#export").addEventListener("click", async () => {
  try {
    const data = await send("export"), d = new Date(), pad = v => String(v).padStart(2, "0");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:"application/json"}));
    const a = el("a");
    a.href = url; a.download = `sitenotes-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    const n = data.notes.length;
    note(n === 1 ? "Exported 1 note." : `Exported ${nf(n)} notes.`);
  } catch (e) { note(e.message, "bad"); }
});
// The file picker would close the toolbar popup: import from a tab instead.
$("#import").addEventListener("click", () => {
  if (inPopup) { void chrome.tabs.create({url:chrome.runtime.getURL("apps/sitenotes/popup.html?import=1")}); window.close(); return; }
  $("#file").click();
});
$("#file").addEventListener("change", async () => {
  const file = $("#file").files[0];
  $("#file").value = "";
  if (!file) return;
  if (file.size > 8e6) { note("This file is too big to be a SiteNotes export.", "bad"); return; }
  try {
    const r = await send("import", {text:await file.text()}), n = r.added + r.updated;
    note(!n ? "Nothing new: every note in this file is already here." : n === 1 ? "Imported 1 note." : `Imported ${nf(n)} notes.`);
    all = await send("list");
    renderEditor(); renderList();
  } catch (e) { note(e.message, "bad"); }
});

// ---------- Live updates and start ----------
// The page note and other windows change notes too.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  let hit = false;
  for (const [k, c] of Object.entries(changes)) {
    if (!k.startsWith(S.NOTE)) continue;
    hit = true;
    if (c.newValue?.key) merge(c.newValue); else forget(k.slice(S.NOTE.length));
  }
  if (hit) { renderEditor(); renderList(); }
});
HubI18n.onChange(() => { renderEditor(); renderList(); });

(async () => {
  if (chrome.extension.inIncognitoContext) {
    $("#private").hidden = false; $("#all").hidden = true;
    return;
  }
  // Opened for an import, this page is the active tab itself: no site to write for.
  if (!params.has("import")) [tab] = await chrome.tabs.query({active:true, currentWindow:true}).catch(() => []);
  here = tab && !tab.incognito ? S.where(tab.url || "") : null;
  const ownPage = !tab || String(tab.url || "").startsWith(chrome.runtime.getURL(""));
  $("#editor").hidden = !here;
  $("#nosite").hidden = !!here || ownPage;
  if (here) buildEditor();
  try { all = await send("list"); } catch (e) { note(e.message, "bad"); }
  if (here) scope = current("page") && !current("site") ? "page" : "site";
  renderEditor(); renderList();
  if (params.has("import")) { $("#import-hint").hidden = false; $("#import").focus(); }
})();
