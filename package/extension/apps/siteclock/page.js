// SiteClock page script: measures the time this site is really in use (visible, focused, and touched in the last minute
// or playing media), and shows the daily limit screen, the focus session screen and the "few minutes left" toast.
// Sends only the hostname and a number of seconds.
(() => {
  "use strict";
  const APP = "siteclock";
  if (window.top !== window) return;
  try { globalThis.__siteClock?.tearDown(); } catch {}
  const host = String(location.hostname || "").toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  if (!/^https?:$/.test(location.protocol) || !host) return;

  const IDLE = 60000, BEAT_EVERY = 15000, MAX_BEAT = 20, MAX_GAP = 5000, TOAST_FOR = 15000;
  const INPUTS = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"];
  let dead = false, state = null, seq = 0, lastInput = Date.now(), lastBeat = Date.now(), ticker = 0, snoozeTimer = 0;
  let screen = null, toast = null;
  const meter = {last:Date.now(), on:false, ms:0}, offs = [];
  const alive = () => !dead && !!globalThis.chrome?.runtime?.id;
  function listen(target, type, fn, opts) { target.addEventListener(type, fn, opts); offs.push(() => target.removeEventListener(type, fn, opts)); }

  // ---------- Active time ----------
  // Credits the time since the last sample when the page was in use at that sample. A long gap (sleep, clock jump) counts MAX_GAP at most.
  function step(m, now, on) {
    const gap = now - m.last;
    if (m.on && gap > 0) m.ms += Math.min(gap, MAX_GAP);
    m.last = now;
    m.on = on;
    return m;
  }
  // Media playing with sound counts as watching or listening; muted background videos do not.
  function mediaPlaying() {
    for (const m of document.querySelectorAll("video,audio")) if (!m.paused && !m.ended && m.readyState > 2 && !m.muted && m.volume > 0) return true;
    return false;
  }
  function inUse(now) {
    if (screen || state?.tracking === false || document.visibilityState !== "visible" || !document.hasFocus()) return false;
    return now - lastInput < IDLE || mediaPlaying();
  }
  function sample() { const now = Date.now(); step(meter, now, inUse(now)); }
  function onInput() {
    const now = Date.now(), wasIdle = now - lastInput >= IDLE;
    lastInput = now;
    if (wasIdle) step(meter, now, inUse(now));
  }
  function onFocusChange(e) {
    const now = Date.now();
    if (e.type === "focus") lastInput = now;
    step(meter, now, inUse(now));
  }
  function tick() {
    if (!alive()) { tearDown(); return; }
    sample();
    if (Date.now() - lastBeat >= BEAT_EVERY) void beat();
  }
  const startTicker = () => { if (!ticker) ticker = setInterval(tick, 1000); };
  const stopTicker = () => { clearInterval(ticker); ticker = 0; };
  function onVisibility() {
    if (document.visibilityState === "visible") {
      lastInput = Date.now(); // coming back to the tab is activity
      sample();
      startTicker();
      void ask("state");
    } else {
      sample();
      stopTicker();
      void beat();
    }
  }
  async function beat() {
    lastBeat = Date.now();
    const whole = Math.floor(meter.ms / 1000);
    if (whole < 1) return;
    meter.ms -= whole * 1000;
    await ask("beat", {seconds:Math.min(whole, MAX_BEAT)});
  }

  // ---------- Worker ----------
  async function ask(op, extra) {
    if (!alive()) return null;
    const id = ++seq;
    let r = null;
    try { r = await chrome.runtime.sendMessage({op:APP + "." + op, host, ...extra}); } catch { return null; }
    await HubI18n.ready;
    if (!alive() || !r?.ok) return null;
    if (id === seq) apply(r.data);
    return r.data;
  }
  function apply(st) {
    if (!st || typeof st !== "object") return;
    state = st;
    clearTimeout(snoozeTimer);
    const wait = (st.snoozedUntil || 0) - Date.now();
    if (wait > 0) snoozeTimer = setTimeout(() => void ask("state"), wait + 500);
    const mode = st.focusBlocked ? "focus" : st.blocked ? "limit" : "";
    if (mode) { hideToast(); showScreen(mode); }
    else { hideScreen(); if (st.warn) showToast(); }
  }

  // ---------- Shared UI bits ----------
  const number = n => new Intl.NumberFormat(HubI18n.locale()).format(n);
  function make(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function svg(size, parts) {
    const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({viewBox:"0 0 24 24", width:size, height:size, fill:"none", stroke:"currentColor", "stroke-width":2,
      "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) s.setAttribute(k, v);
    for (const [tag, attrs] of parts) {
      const e = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      s.append(e);
    }
    return s;
  }
  const clock = size => svg(size, [["circle", {cx:12, cy:12, r:9}], ["path", {d:"M12 7.5V12l3 2"}]]);
  const FONT = `"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif`;

  // ---------- Limit and focus screen (modal dialog in the top layer, page underneath is inert) ----------
  const SCREEN_CSS = `
:host{all:initial}
*{box-sizing:border-box}
dialog{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:24px;border:0;outline:none;
  background:#15181c;color:#eef1f4;font:15px/1.5 ${FONT};display:grid;place-items:center;overflow:auto;overscroll-behavior:contain;color-scheme:dark}
dialog:not([open]){display:none}
dialog::backdrop{background:#15181c}
.panel{width:min(420px,100%);display:grid;justify-items:center;gap:12px;text-align:center;animation:in .25s ease-out}
.mark{display:grid;place-items:center;width:64px;height:64px;border-radius:20px;background:#ff8fb11f;color:#ff8fb1;margin-bottom:6px}
h1{margin:0;font:650 24px/1.25 ${FONT};letter-spacing:-.3px;color:#eef1f4;overflow-wrap:anywhere}
p{margin:0;color:#9ba4af;font-size:15px;line-height:1.5}
.actions{display:grid;gap:10px;width:100%;max-width:300px;margin-top:14px}
button{all:unset;box-sizing:border-box;cursor:pointer;font:inherit;text-align:center}
button:focus-visible{outline:2px solid #ff8fb1;outline-offset:2px}
button:disabled{opacity:.5;cursor:default}
.primary{display:grid;place-items:center;min-height:44px;padding:6px 14px;border-radius:12px;background:#ff8fb1;color:#2a0f19;font-weight:650}
.primary:hover:not(:disabled){background:#ffa9c4}
.secondary{display:grid;place-items:center;min-height:44px;padding:6px 14px;border-radius:12px;background:#262b31;color:#eef1f4;font-weight:600}
.secondary:hover:not(:disabled){background:#2f353c}
.secondary small{display:block;font-size:12px;font-weight:500;line-height:1.3;color:#9ba4af}
.link{justify-self:center;padding:6px 10px;border-radius:8px;color:#9ba4af;font-size:14px;font-weight:600}
.link:hover:not(:disabled){color:#eef1f4}
.brand{display:flex;align-items:center;gap:6px;margin-top:26px;font-size:12px;color:#6f7883}
svg{display:block;flex:none}
@keyframes in{from{opacity:0;transform:translateY(8px)}}
@media (prefers-reduced-motion:reduce){.panel{animation:none}}`;
  const HOST_CSS = "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important";

  function showScreen(mode) {
    if (screen?.mode === mode) { renderScreen(); return; }
    hideScreen();
    const el = document.createElement("toolbelt-siteclock");
    el.style.cssText = HOST_CSS;
    const root = el.attachShadow({mode:"closed"}), dialog = make("dialog"), panel = make("div", "panel"), mark = make("div", "mark");
    const title = make("h1"), text = make("p"), actions = make("div", "actions"), brand = make("p", "brand");
    dialog.tabIndex = -1;
    dialog.autofocus = true;
    dialog.setAttribute("aria-labelledby", "sc-title");
    dialog.setAttribute("aria-describedby", "sc-text");
    title.id = "sc-title"; text.id = "sc-text";
    title.translate = text.translate = false; // built with HubI18n.t: the site name stays as it is
    mark.append(clock(30));
    const button = (cls, label, fn) => { const b = make("button", cls, label); b.type = "button"; b.addEventListener("click", fn); return b; };
    let more = null;
    const closeTab = button("primary", "Close tab", () => { chrome.runtime.sendMessage({op:APP + ".closeTab", host}).catch(() => {}); });
    if (mode === "limit") {
      more = button("secondary", null, () => void act("snooze"));
      more.append(make("span", null, "5 more minutes"), make("small"));
      actions.append(closeTab, more, button("link", "Ignore limit today", () => void act("ignoreToday")));
    } else {
      actions.append(closeTab, button("secondary", "End the session", () => void act("focus.stop")));
    }
    brand.append(clock(14), make("span", null, "SiteClock"));
    panel.append(mark, title, text, actions, brand);
    dialog.append(panel);
    root.append(make("style", null, SCREEN_CSS), dialog);
    // Esc does nothing: leaving the screen takes a deliberate choice.
    dialog.addEventListener("cancel", e => e.preventDefault());
    dialog.addEventListener("close", () => { if (screen?.dialog === dialog) attach(); });
    // Keys pressed on the screen never reach the site's shortcuts.
    for (const type of ["keydown", "keyup", "keypress"]) root.addEventListener(type, e => { if (e.key === "Escape") e.preventDefault(); e.stopPropagation(); });
    screen = {mode, el, root, dialog, title, text, more, timer:0, scroll:null, off:null};
    renderScreen();
    HubI18n.watch(root);
    screen.off = HubI18n.onChange(renderScreen);
    screen.timer = setInterval(guard, 1000);
    document.addEventListener("play", onPlay, true);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    attach();
  }
  function renderScreen() {
    const s = screen, st = state;
    if (!s || !st) return;
    if (s.mode === "limit") {
      s.title.textContent = HubI18n.t("{minutes} min on {host} today", {minutes:number(Math.floor(st.used / 60)), host:st.limitHost || host});
      s.text.textContent = HubI18n.t("You set a limit of {limit} min for this site.", {limit:number(st.limit)});
      const left = st.snoozesLeft || 0, busy = s.root.querySelector("button:disabled.primary");
      if (!busy) s.more.disabled = left < 1;
      s.more.lastChild.textContent = left < 1 ? "None left today" : `${left} of 2 left today`;
    } else {
      const minutes = Math.max(1, Math.ceil(((st.focus?.until || 0) - Date.now()) / 60000));
      s.title.textContent = HubI18n.t("Focus session: {m} min left", {m:number(minutes)});
      s.text.textContent = HubI18n.t("{host} is on your distracting list. It opens again when the session ends.", {host});
    }
  }
  // Puts the screen in place (again, if the site removed it), locks page scrolling and keeps media paused.
  function attach() {
    const s = screen, html = document.documentElement;
    if (!s || !html) return;
    const fresh = !s.el.isConnected;
    if (fresh) html.append(s.el);
    if (!s.dialog.open) { try { s.dialog.showModal(); } catch { s.dialog.setAttribute("open", ""); } }
    if (fresh) s.dialog.focus({preventScroll:true});
    if (!s.scroll) {
      s.scroll = {value:html.style.getPropertyValue("overflow"), priority:html.style.getPropertyPriority("overflow")};
      html.style.setProperty("overflow", "hidden", "important");
    }
    pauseAll();
  }
  function guard() {
    if (!alive()) { tearDown(); return; }
    if (!screen) return;
    attach();
    if (screen.mode !== "focus") return;
    renderScreen();
    if ((state?.focus?.until || 0) <= Date.now()) void ask("state");
  }
  function pauseAll() { for (const m of document.querySelectorAll("video,audio")) if (!m.paused) { try { m.pause(); } catch {} } }
  function onPlay(e) { if (screen && typeof e.target?.pause === "function") e.target.pause(); }
  async function act(op) {
    const s = screen;
    if (!s) return;
    for (const b of s.root.querySelectorAll("button")) b.disabled = true;
    await ask(op);
    if (screen !== s) return;
    for (const b of s.root.querySelectorAll("button")) b.disabled = false;
    renderScreen();
  }
  function hideScreen() {
    const s = screen;
    if (!s) return;
    screen = null;
    clearInterval(s.timer);
    s.off?.();
    document.removeEventListener("play", onPlay, true);
    const html = document.documentElement;
    if (html && s.scroll) {
      if (s.scroll.value) html.style.setProperty("overflow", s.scroll.value, s.scroll.priority);
      else html.style.removeProperty("overflow");
    }
    try { s.dialog.close(); } catch {}
    s.el.remove();
    meter.last = Date.now();
  }

  // ---------- Toast at 80% of a limit (bottom-left: PriceTrail uses bottom-right, ShopCheck top-right) ----------
  const TOAST_CSS = `
:host{all:initial}
*{box-sizing:border-box}
.toast{display:flex;align-items:center;gap:10px;max-width:min(340px,calc(100vw - 32px));padding:8px 6px 8px 10px;border-radius:12px;
  background:#1e2227;color:#eef1f4;font:13px/1.4 ${FONT};box-shadow:0 10px 30px #0000006b,0 0 0 1px #00000040;animation:in .18s ease-out}
.mark{display:grid;place-items:center;width:28px;height:28px;border-radius:9px;background:#ff8fb11f;color:#ff8fb1;flex:none}
.text{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}
button{all:unset;box-sizing:border-box;display:grid;place-items:center;width:28px;height:28px;border-radius:8px;color:#9ba4af;cursor:pointer;flex:none}
button:hover{background:#262b31;color:#eef1f4}
button:focus-visible{outline:2px solid #ff8fb1;outline-offset:1px}
svg{display:block;flex:none}
@keyframes in{from{opacity:0;transform:translateY(6px)}}
@media (prefers-reduced-motion:reduce){.toast{animation:none}}`;
  function showToast() {
    const html = document.documentElement;
    if (toast || !html) return;
    const el = document.createElement("toolbelt-siteclock-toast");
    el.style.cssText = "all:initial!important;position:fixed!important;left:16px!important;bottom:16px!important;z-index:2147483647!important;display:block!important";
    const root = el.attachShadow({mode:"closed"}), box = make("div", "toast"), mark = make("span", "mark"), text = make("span", "text");
    const close = make("button");
    box.setAttribute("role", "status");
    box.setAttribute("aria-label", "SiteClock");
    text.translate = false;
    mark.append(clock(16));
    close.type = "button";
    close.title = "Dismiss";
    close.setAttribute("aria-label", "Dismiss");
    close.append(svg(15, [["path", {d:"M6 6l12 12M18 6 6 18"}]]));
    close.addEventListener("click", hideToast);
    box.append(mark, text, close);
    root.append(make("style", null, TOAST_CSS), box);
    const t = toast = {el, timer:0, off:null};
    const render = () => {
      const st = state, n = Math.max(1, Math.ceil(((st?.limit || 0) * 60 - (st?.used || 0)) / 60));
      text.textContent = HubI18n.t("{n} min left on {host} today", {n:number(n), host:st?.limitHost || host});
    };
    const later = () => { clearTimeout(t.timer); t.timer = setTimeout(hideToast, TOAST_FOR); };
    render();
    HubI18n.watch(root);
    t.off = HubI18n.onChange(render);
    box.addEventListener("pointerenter", () => clearTimeout(t.timer));
    box.addEventListener("focusin", () => clearTimeout(t.timer));
    box.addEventListener("pointerleave", later);
    html.append(el);
    later();
  }
  function hideToast() {
    const t = toast;
    if (!t) return;
    toast = null;
    clearTimeout(t.timer);
    t.off?.();
    t.el.remove();
  }

  // ---------- Start and stop ----------
  function tearDown() {
    if (dead) return;
    dead = true;
    stopTicker();
    clearTimeout(snoozeTimer);
    hideScreen();
    hideToast();
    for (const off of offs.splice(0)) { try { off(); } catch {} }
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    if (globalThis.__siteClock?.tearDown === tearDown) delete globalThis.__siteClock;
  }
  function onMessage(m, sender, respond) {
    if (m?.op === "hub.disable" && m.app === APP) { tearDown(); return; }
    if (m?.op === APP + ".refresh") { respond({ok:true}); void ask("state"); }
  }
  chrome.runtime.onMessage.addListener(onMessage);
  globalThis.__siteClock = {tearDown};
  for (const type of INPUTS) listen(window, type, onInput, {capture:true, passive:true});
  listen(document, "visibilitychange", onVisibility);
  listen(window, "focus", onFocusChange);
  listen(window, "blur", onFocusChange);
  listen(window, "pagehide", () => { sample(); void beat(); });
  listen(window, "pageshow", e => { if (e.persisted) void ask("state"); });
  if (document.visibilityState === "visible") startTicker();
  // Asked right away (document_start), so a blocked site shows the screen before the page is used.
  void ask("state");
})();
