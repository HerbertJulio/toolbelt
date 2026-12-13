// SiteNotes page script: when this site (or this exact page) has a note, shows it as a small sticky note
// (shadow root, bottom-left by default: PriceTrail uses bottom-right and ShopCheck top-right). The note can be
// edited in place, minimized, dragged and closed for this visit. A page without notes costs one storage read.
// Notes are read straight from storage; every write goes through the service worker.
(() => {
  "use strict";
  const APP = "sitenotes";
  if (window.top !== window) return;
  try { globalThis.__siteNotes?.teardown(); } catch {}
  const S = globalThis.SiteNotesShared;
  if (!S || globalThis.chrome?.extension?.inIncognitoContext) return; // nothing is shown or saved in private windows
  let here = S.where(location.href);
  if (!here) return;

  const SCOPES = ["page", "site"]; // the page note goes above the site note
  const DEFAULT_PLACE = {h:"left", x:16, v:"bottom", y:16};
  const notes = {site:null, page:null}, cards = new Map(), drafts = new Set(), closed = new Set();
  let dead = false, meta = null, minimized = false, ownPlace = null, poll = 0, lastHref = location.href;
  let host = null, ui = null, drag = null, justDragged = false, placeTimer = 0;
  const alive = () => !dead && !!globalThis.chrome?.runtime?.id;
  const t = (text, values) => globalThis.HubI18n ? HubI18n.t(text, values) : text;
  const keys = () => ({site:S.noteStore(S.noteKey("site", here)), page:S.noteStore(S.noteKey("page", here)), meta:S.hostStore(here.host)});
  const noteId = scope => S.noteKey(scope, here);
  const valid = n => n && typeof n === "object" && typeof n.text === "string" && (n.scope === "site" || n.scope === "page") ? n : null;
  globalThis.__siteNotes = {teardown};

  // ---------- Data ----------
  const ready = (async () => {
    const k = keys();
    let v;
    try { v = await chrome.storage.local.get([k.site, k.page, k.meta]); } catch { return; }
    if (dead) return;
    notes.site = valid(v[k.site]); notes.page = valid(v[k.page]); meta = v[k.meta] || null;
    minimized = meta?.min === true;
    if (meta) startPoll(); // only sites with notes watch for address changes
    render();
  })();
  // Other tabs and the popup change notes too: storage tells every tab what changed.
  function onStorage(changes, area) {
    if (area !== "local" || dead) return;
    const k = keys();
    let hit = false;
    for (const s of SCOPES) {
      if (!(k[s] in changes)) continue;
      notes[s] = valid(changes[k[s]].newValue); hit = true;
      // Deleted elsewhere (popup, another tab): the card goes too, unless the user is typing in it right now.
      const c = cards.get(s);
      if (!notes[s] && c && !c.dirty && !(document.hasFocus() && ui?.root.activeElement === c.ta)) drafts.delete(s);
    }
    if (k.meta in changes) {
      meta = changes[k.meta].newValue || null; hit = true;
      if (meta) { startPoll(); if (ownPlace && !meta.place) savePlace(); }
    }
    if (hit) render();
  }
  // Single-page sites change the address without a reload: check it every second.
  function startPoll() { if (!poll) poll = setInterval(tick, 1000); }
  function tick() {
    if (!alive()) { teardown(); return; }
    if (host && !host.isConnected) document.documentElement.append(host);
    if (location.href === lastHref) return;
    lastHref = location.href;
    const next = S.where(location.href);
    if (!next || next.host !== here.host || next.path === here.path) return;
    flush(); // pending edits belong to the page they were typed on
    here = next;
    notes.page = null; drafts.delete("page"); dropCard("page");
    const k = keys().page;
    chrome.storage.local.get(k).then(v => { if (!dead && keys().page === k) { notes.page = valid(v[k]); render(); } }).catch(() => {});
    render();
  }

  // ---------- Saving ----------
  async function send(message) {
    if (!alive()) { teardown(); throw Error("SiteNotes was reloaded."); }
    const r = await chrome.runtime.sendMessage({...message, op:APP + "." + message.op});
    if (!r?.ok) throw Error(r?.error || "SiteNotes did not respond.");
    return r.data;
  }
  async function save(card) {
    clearTimeout(card.timer);
    if (!card.dirty) return;
    card.dirty = false;
    const url = here.scheme + "://" + here.host + here.path;
    try {
      const n = await send({op:"save", url, scope:card.scope, text:card.ta.value, color:notes[card.scope]?.color});
      status(card, n ? "Saved" : "Empty notes are not kept.");
    } catch (e) { card.dirty = true; status(card, e.message, true); }
  }
  function flush() { for (const c of cards.values()) if (c.dirty) void save(c); }
  function sendPlace() {
    clearTimeout(placeTimer); placeTimer = 0;
    send({op:"place", url:location.href, place:ownPlace || meta?.place || null, min:minimized}).catch(() => {});
  }
  function savePlace() { clearTimeout(placeTimer); placeTimer = setTimeout(sendPlace, 300); }
  // Hidden tabs get slow timers: save what is waiting as soon as the user leaves the tab.
  function onHide() {
    if (!document.hidden || dead) return;
    flush();
    if (placeTimer) sendPlace();
  }

  // ---------- Note ----------
  const CSS = `
:host{all:initial}
.sn{--ink:#1f2328;--soft:#4a5058;font:13px/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;color:var(--ink);
  -webkit-font-smoothing:antialiased;text-align:left}
.sn *{box-sizing:border-box}
[hidden]{display:none!important}
[data-color=yellow]{--bg:#fff3a3;--fold:#e6d478}
[data-color=green]{--bg:#d4f0c6;--fold:#b1d5a0}
[data-color=blue]{--bg:#d6e7ff;--fold:#abc7ec}
[data-color=pink]{--bg:#ffd8e5;--fold:#e9b2c6}
button{all:unset;box-sizing:border-box;cursor:pointer;color:var(--ink)}
button:focus-visible{outline:2px solid var(--ink);outline-offset:-2px}
svg{display:block;flex:none}
.stack{display:grid;gap:8px;width:260px;max-height:calc(100vh - 24px);filter:drop-shadow(0 1px 2px #0000002e) drop-shadow(0 8px 18px #00000033);
  animation:in .18s ease-out}
.note{position:relative;display:grid;min-height:0;background:var(--bg);border-radius:6px 6px 0 6px;
  clip-path:polygon(0 0,100% 0,100% calc(100% - 18px),calc(100% - 18px) 100%,0 100%)}
.note::after{content:"";position:absolute;right:0;bottom:0;width:18px;height:18px;border-top-left-radius:4px;
  background:linear-gradient(to bottom right,var(--fold) 50%,transparent 50%)}
.bar{display:flex;align-items:center;gap:2px;padding:5px 5px 0 4px;cursor:grab;touch-action:none;user-select:none}
.bar:active{cursor:grabbing}
.grip{display:grid;place-items:center;width:24px;height:28px;border-radius:6px;color:var(--soft);cursor:grab;touch-action:none}
.site{flex:1;min-width:0;font-size:12px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.icon{display:grid;place-items:center;width:28px;height:28px;border-radius:7px;color:var(--soft)}
.icon:hover,.grip:hover{background:#0000000f;color:var(--ink)}
textarea{all:unset;display:block;box-sizing:border-box;width:100%;min-height:62px;max-height:42vh;overflow-y:auto;padding:6px 12px 4px;
  font:inherit;font-size:13px;line-height:1.45;color:var(--ink);white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin;cursor:text}
.note+.note textarea,.note:has(+.note) textarea{max-height:26vh}
textarea::placeholder{color:#5c626a}
textarea:focus{box-shadow:inset 0 -2px 0 #1f232833}
.foot{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:2px 24px 8px 12px;font-size:12px;color:var(--soft)}
.foot .scope{font-weight:600}
.foot .status{text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.foot .status.bad{color:#8f1d0b;font-weight:600;white-space:normal}
.tab{display:flex;align-items:center;gap:6px;height:34px;padding:0 13px 0 10px;border-radius:999px;background:var(--bg);font-size:12.5px;font-weight:650;
  box-shadow:0 1px 2px #0000002e,0 6px 16px #00000033;cursor:pointer;touch-action:none;user-select:none;animation:in .18s ease-out}
.tab:hover{filter:brightness(.97)}
@keyframes in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.stack,.tab{animation:none}}`;
  const NS = "http://www.w3.org/2000/svg";
  const ICONS = {min:"M6 12h12", x:"M7 7l10 10M17 7 7 17", note:"M5 5h14v9l-5 5H5zM14 19v-5h5M9 9h6M9 12.5h3"};
  function svg(tag, attrs) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; }
  function icon(name, size = 16) {
    const s = svg("svg", {viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":2,
      "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"});
    if (name === "grip") for (const [x, y] of [[9, 6], [15, 6], [9, 12], [15, 12], [9, 18], [15, 18]]) s.append(svg("circle", {cx:x, cy:y, r:1.6, fill:"currentColor", stroke:"none"}));
    else s.append(svg("path", {d:ICONS[name]}));
    return s;
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function iconButton(cls, title, name) {
    const b = el("button", cls); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.append(icon(name)); return b;
  }

  function build() {
    host = document.createElement("div");
    host.style.cssText = "all:initial!important;position:fixed!important;z-index:2147483647!important;display:block!important;left:16px!important;bottom:16px!important";
    const root = host.attachShadow({mode:"closed"}), sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS); root.adoptedStyleSheets = [sheet];
    const wrap = el("div", "sn"), stack = el("div", "stack"), bar = el("div", "bar");
    const grip = iconButton("grip", "Move note (arrow keys)", "grip"), site = el("span", "site");
    site.translate = false;
    const min = iconButton("icon", "Minimize", "min"), close = iconButton("icon", "Close for this visit", "x");
    bar.append(grip, site, min, close);
    const tab = el("button", "tab"), tabLabel = el("span");
    tab.type = "button"; tab.title = "Show note"; tab.append(icon("note"), tabLabel);
    stack.setAttribute("role", "region");
    stack.setAttribute("aria-label", "SiteNotes");
    wrap.append(stack, tab);
    root.append(wrap);
    globalThis.HubI18n?.watch(root);
    ui = {root, wrap, stack, bar, grip, site, tab, tabLabel};

    // Keys typed in the note must not reach the site's shortcuts (YouTube "k", GitHub "/"...).
    for (const type of ["keydown", "keyup", "keypress"]) wrap.addEventListener(type, e => e.stopPropagation());
    min.addEventListener("click", () => { flush(); minimized = true; render(); savePlace(); ui?.tab.focus(); });
    close.addEventListener("click", () => {
      flush();
      for (const s of SCOPES) if (notes[s] || drafts.has(s)) closed.add(noteId(s));
      drafts.clear();
      render();
    });
    tab.addEventListener("click", () => {
      if (justDragged) return;
      minimized = false; render(); savePlace();
      cards.values().next().value?.ta.focus();
    });
    for (const handle of [bar, tab]) {
      handle.addEventListener("pointerdown", onDown);
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    }
    grip.addEventListener("keydown", e => {
      const step = e.shiftKey ? 40 : 10, d = {ArrowLeft:[-step, 0], ArrowRight:[step, 0], ArrowUp:[0, -step], ArrowDown:[0, step]}[e.key];
      if (!d) return;
      e.preventDefault();
      const r = host.getBoundingClientRect();
      moveTo(r.left + d[0], r.top + d[1], r);
      ownPlace = anchor(host.getBoundingClientRect());
      savePlace();
    });
    addEventListener("resize", onResize);
    document.documentElement.append(host);
  }

  function makeCard(scope) {
    const box = el("section", "note"), ta = document.createElement("textarea");
    ta.maxLength = S.MAX_TEXT; ta.rows = 3; ta.spellcheck = true;
    const foot = el("div", "foot"), label = el("span", "scope", scope === "site" ? "Whole site" : "This page only"), state = el("span", "status");
    state.setAttribute("aria-live", "polite");
    foot.append(label, state);
    box.append(ta, foot);
    const card = {scope, box, ta, state, timer:0, dirty:false, shown:0};
    ta.addEventListener("input", () => {
      card.dirty = true; drafts.add(scope); grow(ta); counter(card);
      clearTimeout(card.timer); card.timer = setTimeout(() => void save(card), 700);
    });
    ta.addEventListener("blur", () => void save(card));
    labels(card);
    return card;
  }
  // Attributes of a textarea are not translated by HubI18n.watch: set them in the interface language here.
  function labels(card) {
    card.ta.placeholder = t(card.scope === "site" ? "Write a note for this site…" : "Write a note for this page…");
    card.ta.setAttribute("aria-label", t(card.scope === "site" ? "Note for this site" : "Note for this page"));
  }
  function grow(ta) { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + 2 + "px"; }
  function status(card, text, bad = false) {
    clearTimeout(card.shown);
    card.state.textContent = text || "";
    card.state.className = bad ? "status bad" : "status";
    if (text && !bad) card.shown = setTimeout(() => counter(card), 2500);
  }
  const nf = n => new Intl.NumberFormat(globalThis.HubI18n?.locale() || "en-US").format(n);
  function counter(card) {
    const n = card.ta.value.length;
    if (card.state.classList.contains("bad") && card.dirty) return;
    card.state.className = "status";
    card.state.textContent = n >= S.MAX_TEXT - 500 ? `${nf(n)} of ${nf(S.MAX_TEXT)} characters` : "";
  }
  function dropCard(scope) {
    const c = cards.get(scope);
    if (!c) return;
    clearTimeout(c.timer); clearTimeout(c.shown);
    c.box.remove(); cards.delete(scope);
  }

  function render() {
    if (dead) return;
    const shown = SCOPES.filter(s => (notes[s] || drafts.has(s)) && !closed.has(noteId(s)));
    if (!shown.length) {
      for (const s of SCOPES) dropCard(s);
      host?.style.setProperty("display", "none", "important");
      return;
    }
    if (!host) build();
    host.style.setProperty("display", "block", "important");
    for (const s of SCOPES) if (!shown.includes(s)) dropCard(s);
    for (const s of shown) {
      let c = cards.get(s);
      const text = notes[s]?.text || "", fresh = !c;
      if (!c) { c = makeCard(s); cards.set(s, c); }
      c.box.dataset.color = notes[s]?.color || "yellow";
      // A newer text from the popup or another tab replaces this one, unless the user has unsaved typing here.
      if (fresh || (!c.dirty && c.ta.value !== text)) {
        const focused = ui.root.activeElement === c.ta, at = c.ta.selectionStart;
        c.ta.value = text;
        if (focused) c.ta.setSelectionRange(Math.min(at, text.length), Math.min(at, text.length));
        counter(c);
      }
    }
    // Page note above the site note; nodes move only when the order is wrong (moving a node drops its focus).
    const boxes = shown.map(s => cards.get(s).box);
    if (boxes.some((b, i) => ui.stack.children[i] !== b) || ui.stack.children.length !== boxes.length) ui.stack.replaceChildren(...boxes);
    if (boxes[0].firstElementChild !== ui.bar) boxes[0].prepend(ui.bar);
    ui.site.textContent = here.host;
    ui.stack.hidden = minimized;
    ui.tab.hidden = !minimized;
    ui.tab.dataset.color = notes[shown[0]]?.color || "yellow";
    ui.tabLabel.textContent = shown.length > 1 ? `${shown.length} notes` : "1 note";
    if (!minimized) for (const c of cards.values()) grow(c.ta);
    applyPlace();
  }

  // ---------- Position ----------
  // Saved as the distance from the nearest side and the nearest top or bottom edge, so it stays in that corner in any window size.
  function viewport() {
    const d = document.documentElement;
    return {w:Math.min(innerWidth, d.clientWidth || innerWidth), h:Math.min(innerHeight, d.clientHeight || innerHeight)};
  }
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  function set(styles) { for (const [k, v] of Object.entries(styles)) host.style.setProperty(k, v, "important"); }
  function applyPlace() {
    if (!host || drag?.moved) return;
    const p = ownPlace || meta?.place || DEFAULT_PLACE, r = host.getBoundingClientRect(), vp = viewport();
    const x = Math.round(clamp(p.x, 0, vp.w - r.width)), y = Math.round(clamp(p.y, 0, vp.h - r.height));
    set(p.h === "right" ? {left:"auto", right:x + "px"} : {left:x + "px", right:"auto"});
    set(p.v === "top" ? {top:y + "px", bottom:"auto"} : {top:"auto", bottom:y + "px"});
  }
  function anchor(r) {
    const vp = viewport(), h = r.left + r.width / 2 < vp.w / 2 ? "left" : "right", v = r.top + r.height / 2 < vp.h / 2 ? "top" : "bottom";
    return {h, x:Math.round(h === "left" ? r.left : vp.w - r.right), v, y:Math.round(v === "top" ? r.top : vp.h - r.bottom)};
  }
  function moveTo(left, top, r) {
    const vp = viewport();
    set({left:Math.round(clamp(left, 0, vp.w - r.width)) + "px", top:Math.round(clamp(top, 0, vp.h - r.height)) + "px", right:"auto", bottom:"auto"});
  }
  function onDown(e) {
    if (e.button !== 0 || (e.target.closest("button") && !e.target.closest(".grip,.tab"))) return;
    const r = host.getBoundingClientRect();
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY, r, moved:false};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    e.preventDefault();
    moveTo(drag.r.left + dx, drag.r.top + dy, drag.r);
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    if (!moved) return;
    // The click that follows a drag must not open the minimized note.
    justDragged = true; setTimeout(() => { justDragged = false; }, 0);
    ownPlace = anchor(host.getBoundingClientRect());
    applyPlace();
    savePlace();
  }
  function onResize() { applyPlace(); }

  // ---------- Right-click "Add note to this site" ----------
  function openFromMenu(append) {
    closed.delete(noteId("site")); drafts.add("site");
    if (minimized) { minimized = false; savePlace(); }
    render();
    const c = cards.get("site");
    if (!c) return;
    if (append) {
      const before = c.ta.value.replace(/\s+$/, "");
      c.ta.value = (before ? before + "\n" : "") + append.slice(0, Math.max(0, S.MAX_TEXT - before.length - 1));
      c.dirty = true; grow(c.ta); void save(c);
    }
    c.ta.focus();
    c.ta.setSelectionRange(c.ta.value.length, c.ta.value.length);
  }

  function onMessage(m, sender, respond) {
    if (dead || sender.id !== chrome.runtime.id) return;
    if (m?.op === "hub.disable" && m.app === APP) teardown();
    else if (m?.op === APP + ".open") {
      void ready.then(() => { if (!dead) openFromMenu(typeof m.append === "string" ? S.cleanText(m.append) : ""); });
      respond({ok:true});
    }
  }
  const offLanguage = globalThis.HubI18n?.onChange(() => { for (const c of cards.values()) labels(c); render(); });
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.storage.onChanged.addListener(onStorage);
  document.addEventListener("visibilitychange", onHide);

  function teardown() {
    if (dead) return;
    dead = true;
    clearInterval(poll); clearTimeout(placeTimer);
    for (const s of SCOPES) dropCard(s);
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    try { chrome.storage.onChanged.removeListener(onStorage); } catch {}
    try { offLanguage?.(); } catch {}
    removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onHide);
    host?.remove(); host = null; ui = null;
    if (globalThis.__siteNotes?.teardown === teardown) delete globalThis.__siteNotes;
  }
})();
