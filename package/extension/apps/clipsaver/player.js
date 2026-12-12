(() => {
  "use strict";
  const VERSION = "6.1.0", F = VideoSources, R = VideoRules, S = ClipSaverSites;
  if ([location.href, ...Array.from(location.ancestorOrigins || [])].some(R.meeting)) return;
  // After the extension reloads, the old copy loses access to Chrome and gives way to the new one.
  const prior = globalThis.__clipSaver;
  if (prior?.alive()) return;
  try { prior?.teardown(); } catch {}
  const life = new AbortController(), listen = {signal:life.signal};
  let dead = false;
  const alive = () => !dead && !!globalThis.chrome?.runtime?.id;
  globalThis.__clipSaver = {version:VERSION, alive, teardown};

  const videos = new Map(), anchors = new Map(), roots = new Map(), latest = new Map(), encrypted = new WeakSet();
  const linkSelector = 'a[href*="/reel/"],a[href*="/reels/"],a[href*="/p/"],a[href*="/shorts/"],a[href*="/watch?"],a[href*="/video/"],a[href*="/videos/"],a[href*="/posts/"],a[href*="/feed/update/"]';
  const excluded = "[hidden],[data-ad-slot],[data-ad-client],.ad-showing,.video-ads,[data-testid=ad_player]";
  const busyPhases = ["queued","checking","running","cancelling"];
  const interactiveSel = 'a[href],button,[role=button],[role=link],[role=menuitem],[role=tab],[role=checkbox],[role=switch],[role=slider],input,select,textarea,summary,label,[onclick],[contenteditable=""],[contenteditable=true]';
  const docLayer = document.createElement("div");
  docLayer.dataset.scUi = "layer";
  docLayer.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;";
  let preferences = R.prefs(), enabled = false, route = "", frameUrl = location.href, epoch = 0, serial = 0, raf = 0, idleTimer = 0;
  const firstUrl = performance.getEntriesByType("navigation")[0]?.name || location.href;
  let readdTimer = 0, streams = [], discovery = null, refreshTimer = 0, lastContext = null, menu = null, siteHost = "", virtual = null, thumb = null, toastHost = null;
  const pointer = {x:-1, y:-1, at:0};
  // Interface language (core/i18n.js). Older registrations may inject this script without it.
  const tr = text => globalThis.HubI18n ? HubI18n.t(text) : text;
  const translate = root => globalThis.HubI18n?.watch(root); // only ClipSaver's own shadow roots, never the page

  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
:host{all:initial;line-height:0}
.sc{--h:32px;--fs:13px;all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--h);min-width:var(--h);padding:0 13px 0 10px;border-radius:999px;background:#c8f542;color:#12160b;font:650 var(--fs)/1 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;letter-spacing:.01em;white-space:nowrap;cursor:pointer;box-shadow:0 0 0 1px #12160b2e,0 2px 6px #0000003d,0 8px 22px #00000026;transition:background .12s,transform .1s,opacity .15s;user-select:none;opacity:var(--alpha,1)}
.sc:hover{background:#d8ff66;opacity:1}.sc:active{transform:scale(.96)}
.sc:focus-visible{outline:2px solid #fff;outline-offset:2px}
.ic{position:relative;display:grid;place-items:center;width:calc(var(--h)*.56);height:calc(var(--h)*.56);flex:none}
.ic>svg{width:100%;height:100%}
.ring{position:absolute;inset:-4px;width:calc(100% + 8px);height:calc(100% + 8px);transform:rotate(-90deg);overflow:visible}
.ring circle{fill:none;stroke-width:2.6}.ring .track{stroke:#c8f54238}.ring .fill{stroke:#c8f542;stroke-linecap:round;transition:stroke-dashoffset .3s}
.q{font-weight:600;opacity:.6;font-size:calc(var(--fs) - 1px)}
.sc.compact{padding:0;width:var(--h);gap:0;opacity:var(--alpha,1)}.sc.compact .tx,.sc.compact .q{display:none}
[data-status=checking] .ic>svg{animation:pulse 1.1s ease-in-out infinite}@keyframes pulse{50%{opacity:.3}}
.sc[data-status=busy],.sc[data-status=done]{background:#12160b;color:#c8f542;box-shadow:0 0 0 1px #c8f54259,0 6px 18px #0000004d}
.sc[data-status=failed]{background:#2b2e33;color:#ffb39f;box-shadow:0 0 0 1px #ffffff1f,0 4px 14px #0000004d}
.sc.yt{--h:36px;--fs:14px;font-family:Roboto,Arial,sans-serif;font-weight:500;padding:0 16px 0 12px;box-shadow:none;margin-left:8px}
.sc.bar{box-shadow:0 0 0 1px #12160b26;margin:0 4px}
.sc.player{--h:26px;--fs:12px;box-shadow:none;margin:0 6px}
.sc.thumb{box-shadow:0 0 0 1px #12160b40,0 3px 10px #00000059}
.rail{all:unset;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;gap:5px;cursor:pointer;font:600 12px/1.2 "Segoe UI",system-ui,sans-serif;color:var(--rail-fg,#fff);margin:8px 0;user-select:none}
.rail .disc{display:grid;place-items:center;width:48px;height:48px;border-radius:50%;background:#c8f542;color:#12160b;box-shadow:0 2px 10px #00000052;transition:background .12s,transform .1s}
.rail .disc .ic{width:26px;height:26px}.rail:hover .disc{background:#d8ff66}.rail:active .disc{transform:scale(.94)}
.rail[data-status=busy] .disc,.rail[data-status=done] .disc{background:#12160b;color:#c8f542;box-shadow:inset 0 0 0 2px #c8f542,0 2px 10px #00000052}.rail[data-status=failed] .disc{background:#2b2e33;color:#ffb39f;box-shadow:inset 0 0 0 2px #ffb39f80,0 2px 10px #00000052}
.rail:focus-visible .disc{outline:2px solid currentColor;outline-offset:2px}
@media (prefers-reduced-motion:reduce){.sc,.rail .disc{transition:none}[data-status=checking] .ic>svg{animation:none}}
.toast{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:8px;max-width:min(440px,calc(100vw - 24px));padding:10px 14px;border-radius:12px;background:#15181cf2;color:#f3f5f7;font:500 13px/1.35 "Segoe UI",system-ui,sans-serif;box-shadow:0 12px 34px #00000059,0 0 0 1px #ffffff14;animation:in .18s ease-out}
.toast b{color:#c8f542;font-weight:650}.toast.bad b{color:#ff9f88}
@keyframes in{from{opacity:0;transform:translateY(8px)}}
`);

  async function send(data) {
    if (!alive()) { teardown(); throw Error("The extension was reloaded. Refresh the page."); }
    let response;
    try { response = await chrome.runtime.sendMessage(data); }
    catch (e) { if (!alive()) teardown(); throw Error("The extension was updated. Reload this tab (F5)."); }
    if (!response?.ok) throw Error(response?.error || "The extension needs to be reloaded.");
    return response.data;
  }
  function element(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; }
  function style(el, css) { if (el._scStyle !== css) { el._scStyle = css; el.style.cssText = css; } }
  function geometry(el) {
    const b = el.getBoundingClientRect(), left = Math.max(0,b.left), top = Math.max(0,b.top), right = Math.min(innerWidth,b.right), bottom = Math.min(innerHeight,b.bottom);
    return {b, left, top, right, bottom, area:Math.max(0,right-left)*Math.max(0,bottom-top)};
  }
  function rendered(el) {
    const b = el.getBoundingClientRect(); if (!el.isConnected || b.width < 64 || b.height < 36) return false;
    const c = getComputedStyle(el); if (c.display === "none" || c.visibility === "hidden") return false;
    // TikTok keeps the <video> at opacity 0 while it plays; a playing video with a frame counts as visible.
    return Number(c.opacity) > 0 || el.localName === "video" && !el.paused && el.readyState >= 2;
  }
  function barred(v) { return !!(F.cameraStream(v) || v.mediaKeys || encrypted.has(v) || v.duration === Infinity || v.closest(excluded)); }
  // Only count the modal that is actually on screen (sites leave closed modals in the DOM).
  function openModal() {
    for (const m of document.querySelectorAll("dialog:modal,[role=dialog][aria-modal=true]")) {
      const b = m.getBoundingClientRect(), c = getComputedStyle(m);
      if (b.width > 40 && b.height > 40 && c.visibility !== "hidden" && Number(c.opacity) > 0.05 && c.display !== "none") return m;
    }
    return null;
  }
  function primaryVideo(ignoreModal = false) {
    const modal = !ignoreModal && openModal();
    let winner = null, best = 0;
    for (const [v] of videos) {
      if (!rendered(v) || barred(v) || (modal && !modal.contains(v))) continue;
      const g = geometry(v); if (!g.area) continue;
      const explicit = !!v.closest("ytd-watch-flexy #movie_player,ytd-reel-video-renderer[is-active]");
      const score = g.area*(v.paused ? 1 : 2) + (explicit ? 1e8 : 0);
      if (score > best) { winner = v; best = score; }
    }
    return winner;
  }
  const canonical = () => F.post(location.href);
  function cardOf(t) {
    if (!t.v) return null;
    if (!t.card || !t.card.isConnected || !t.card.contains(t.v) || Date.now() - t.cardAt > 3000) { t.card = S.owner(t.v); t.cardAt = Date.now(); }
    return t.card;
  }
  function descriptor(t) {
    if (!enabled) return null;
    if (!t.v) return t.explicitData || F.pageDescriptor(location.href,{title:document.title});
    if (!rendered(t.v) || barred(t.v) || S.skipOverlay(t.v)) return null; // thumbnail previews use the thumbnail's button
    // A login prompt on top doesn't change which video is the page's main one.
    const standalone = canonical(), primary = !!standalone && t.v === primaryVideo(true);
    const resourceKey = [t.v.currentSrc, t.v.getAttribute("src"), t.v.poster].join("|");
    if (t.resourceKey !== resourceKey) { t.resourceKey = resourceKey; t.mediaRequests = []; t.resourceSince = Date.now(); if (t.resolvedFor && t.resolvedFor !== resourceKey && !t.v.currentSrc.startsWith("blob:")) t.resolved = null; }
    const data = F.describe(t.v,[...videos.keys()].filter(rendered).length,streams,encrypted.has(t.v),primary,t.mediaRequests) || t.resolved || null;
    if (data && !data.hint.poster && t.v.readyState >= 2 && t.v.videoWidth && t.v.videoHeight) {
      const source = t.v.currentSrc || data.items[0].url;
      if (t.frameSource !== source) {
        t.frameSource = source; t.poster = "";
        try {
          const canvas = document.createElement("canvas"), scale = Math.min(1,224/t.v.videoWidth,160/t.v.videoHeight);
          canvas.width = Math.max(1,Math.round(t.v.videoWidth*scale)); canvas.height = Math.max(1,Math.round(t.v.videoHeight*scale));
          canvas.getContext("2d").drawImage(t.v,0,0,canvas.width,canvas.height);
          const jpg = canvas.toDataURL("image/jpeg",0.59); if (jpg.length <= 23000) t.poster = jpg;
        } catch {} // The browser may allow showing the video but restrict reading its pixels.
      }
      data.hint.poster = t.poster;
    }
    if (data && standalone && primary) {
      const index = new URL(location.href).searchParams.get("img_index");
      if (/^[1-9]\d?$/.test(index || "")) data.hint.itemIndex = Number(index);
    }
    return data;
  }
  // Feed videos without a visible link: the button appears and the link is fetched on click.
  function deferrable(t) {
    return !!t.v && ["linkedin","facebook","instagram"].includes(S.site()) && rendered(t.v) && !barred(t.v) && !S.skipOverlay(t.v);
  }
  function layer() {
    const f = document.fullscreenElement, dialog = document.querySelector("dialog:modal");
    const parent = f && f.localName !== "video" ? f : dialog || document.documentElement;
    if (docLayer.parentNode !== parent) parent.append(docLayer);
    return docLayer;
  }
  function layoutSoon() { if (!raf && !dead) raf = requestAnimationFrame(layout); }
  function stopTimer(t) { clearTimeout(t.timer); t.timer = 0; t.due = 0; }
  function reset(t, invalid = false) {
    if (menu?.target === t && (t.key || invalid)) removeMenu();
    stopTimer(t); t.seq++;
    if (t.id) void send({op:invalid ? "suppress" : "leave", id:t.id, instance:t.instance}).catch(() => {});
    t.id = null; t.key = ""; t.sig = ""; t.row = null; t.job = null; t.host.remove();
  }
  function schedule(t, delay = 130) {
    const due = Date.now() + delay;
    if (t.timer && t.due <= due) return;
    stopTimer(t); t.due = due; t.timer = setTimeout(() => { t.timer = 0; void evaluate(t).catch(() => {}); }, delay);
  }
  function apply(t, row) { t.row = row; layoutSoon(); }
  async function evaluate(t) {
    const d = descriptor(t);
    if (!d) {
      if (t.key) reset(t, !!(t.v && (encrypted.has(t.v) || t.v.mediaKeys || t.v.duration === Infinity)));
      const was = t.deferred; t.deferred = deferrable(t); if (was !== t.deferred) layoutSoon();
      if (t.deferred && !t.probing && t.probedFor !== t.resourceKey && geometry(t.v).area > 0) {
        t.probing = true; t.probedFor = t.resourceKey;
        void identityFromPage(t).then(url => { if (url && !descriptor(t) && resolveFrom(t, url)) schedule(t, 0); }).finally(() => { t.probing = false; });
      }
      return;
    }
    t.deferred = false;
    const key = F.identity(d.items[0].url);
    if (key !== t.key) { reset(t); t.key = key; }
    const visible = !document.hidden && (!t.v || geometry(t.v).area > 0);
    const sig = JSON.stringify([epoch,key,d.items,d.hint,visible]);
    if (t.sig === sig && Date.now() - t.last < 19*60000) return;
    t.sig = sig; t.last = Date.now(); const seq = ++t.seq;
    try {
      const result = await send({op:"register", data:d, visible:visible && !t.weakOnly, weak:!t.v, route, instance:t.instance});
      if (t.seq !== seq || !result.row || t.v && !t.v.isConnected) return;
      t.id = result.row.id;
      const cached = latest.get(t.id); apply(t, cached && cached.changed >= result.row.changed ? cached : result.row);
      if (result.job) t.job = result.job;
      if (menu?.target === t) menu.recheck();
    } catch { if (t.seq === seq) t.sig = ""; }
  }
  function freshState(t) {
    const d = descriptor(t);
    if (!d || F.identity(d.items[0].url) !== t.key) { reset(t); schedule(t,0); return false; }
    return true;
  }

  // ---------- Post link via the site's own menu ----------
  function press(el) {
    const opts = {bubbles:true, cancelable:true, composed:true, view:window, button:0};
    for (const type of ["pointerdown","mousedown","pointerup","mouseup"]) el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, opts));
    el.click();
  }
  function escape() { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",keyCode:27,bubbles:true,composed:true})); }
  async function waitFor(fn, ms) {
    const end = Date.now() + ms;
    for (;;) { const v = fn(); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 80)); }
  }
  async function copyLinkFromMenu(card, why = {}) {
    const trigger = S.menuTrigger(card); if (!trigger) { why.copy = "no menu button"; return ""; }
    await send({op:"captureCopy"}).catch(() => {});
    const got = new Promise(resolve => {
      const on = e => { if (e.source === window && e.data && e.data.__clipsaver === "copied") { removeEventListener("message", on); resolve(String(e.data.text || "")); } };
      addEventListener("message", on); setTimeout(() => { removeEventListener("message", on); resolve(""); }, 6000);
    });
    const scrollX0 = scrollX, scrollY0 = scrollY;
    press(trigger);
    const item = await waitFor(() => S.copyLinkItem(), 4500);
    if (!item) { escape(); why.copy = "menu has no “Copy link”"; return ""; }
    press(item);
    const text = await got;
    if (S.copyLinkItem()) escape();
    if (scrollX !== scrollX0 || scrollY !== scrollY0) scrollTo(scrollX0, scrollY0);
    const clean = text.trim().split(/\s/).find(s => /^https?:\/\//.test(s)) || "";
    if (!clean) why.copy = "the site didn't provide the copied link";
    return F.post(clean) || (R.publicUrl(clean) && F.network(new URL(clean).hostname) ? clean : "");
  }
  // Post link read from the site's own data (React props), without opening menus.
  async function identityFromPage(t) {
    const site = S.site(); if (!t.v || !["linkedin","instagram","facebook"].includes(site)) return "";
    const token = "sc" + Math.random().toString(36).slice(2, 12);
    t.v.setAttribute("data-sc-probe", token);
    try {
      const res = await send({op:"pageIdentity", token, site});
      for (const c of res?.candidates || []) {
        const url = F.post(/^urn:li:/.test(c) ? "https://www.linkedin.com/feed/update/" + c + "/" : c);
        if (url && F.network(new URL(url).hostname) === site) return url;
      }
    } catch {} finally { t.v.removeAttribute("data-sc-probe"); }
    return "";
  }
  function resolveFrom(t, url) {
    const base = F.pageDescriptor(url,{title:tr({linkedin:"LinkedIn video",facebook:"Facebook video",instagram:"Instagram video"}[S.site()] || "Feed video"), poster:F.http(t.v.poster) || ""});
    if (!base) return null;
    base.hint = {...base.hint, width:t.v.videoWidth || 0, height:t.v.videoHeight || 0, duration:Number.isFinite(t.v.duration) ? t.v.duration : 0};
    t.resolved = base; t.resolvedFor = t.resourceKey;
    return base;
  }
  async function ensureData(t) {
    const d = descriptor(t); if (d) return d;
    if (!t.v || !deferrable(t)) return null;
    toast("Getting this post's link…");
    const why = {};
    let url = await identityFromPage(t);
    if (!url) url = await copyLinkFromMenu(cardOf(t), why);
    hideToast();
    if (!url) throw Error("Couldn't find this post's link" + (why.copy ? " (" + why.copy + ")" : "") + ". Open the post on its own and try again.");
    const base = resolveFrom(t, url);
    if (!base) throw Error("The link found isn't a recognized post.");
    await evaluate(t);
    return base;
  }

  // ---------- Button ----------
  function makeState(v, kind = "") {
    const e = element("span"); e.dataset.scUi = "button";
    const root = e.attachShadow({mode:"closed"}); root.adoptedStyleSheets = [sheet];
    const btn = element("button","sc"); btn.type = "button"; btn.setAttribute("aria-haspopup","dialog"); btn.setAttribute("aria-expanded","false");
    const ic = element("span","ic"), tx = element("span","tx","Download"), q = element("span","q"), disc = element("span","disc");
    const ring = document.createElementNS("http://www.w3.org/2000/svg","svg");
    ring.setAttribute("viewBox","0 0 24 24"); ring.classList.add("ring");
    for (const c of ["track","fill"]) { const el = document.createElementNS(ring.namespaceURI,"circle"); el.setAttribute("cx","12"); el.setAttribute("cy","12"); el.setAttribute("r","11"); el.setAttribute("class",c); ring.append(el); }
    ring.lastChild.setAttribute("stroke-dasharray","69.12"); ring.lastChild.setAttribute("stroke-dashoffset","69.12");
    ic.append(S.graphic("down"));
    btn.append(ic, tx, q); root.append(btn); translate(root);
    const t = {v, host:e, root, btn, ic, tx, q, disc, ring, icon:"down", kind, look:"", id:null, key:"", sig:"", seq:0, instance:"p"+(++serial), controller:new AbortController(), crowded:false};
    btn.addEventListener("click", event => {
      if (!event.isTrusted) return;
      event.preventDefault(); event.stopPropagation();
      if (preferences.click === "quick" && !event.shiftKey && t.job?.phase !== "done" && !busyPhases.includes(t.job?.phase)) void quick(t).catch(err => toast(err.message, true));
      else openFor(t);
    });
    for (const type of ["pointerdown","mousedown","mouseup","pointerup","dblclick","contextmenu"]) btn.addEventListener(type, ev => ev.stopPropagation());
    return t;
  }
  function setShape(t, shape) {
    if (t.shape === shape) return;
    t.shape = shape;
    if (shape === "rail") { t.btn.className = "rail"; t.disc.replaceChildren(t.ic); t.btn.replaceChildren(t.disc, t.tx); }
    else { t.btn.className = "sc " + shape; t.btn.replaceChildren(t.ic, t.tx, t.q); }
  }
  function paint(t, opts = {}) {
    const job = t.job, phase = job?.phase, busy = busyPhases.includes(phase);
    const justDone = phase === "done" && Date.now() - (t.doneAt || 0) < 9000;
    const status = busy ? "busy" : justDone || t.row?.saved ? "done" : t.row?.status === "failed" ? "failed" : t.row?.status === "checking" ? "checking" : "ready";
    const pct = busy && Number.isFinite(job.percent) ? Math.round(job.percent) : null;
    t.btn.dataset.status = status;
    const iconName = status === "done" ? "check" : status === "failed" ? "alert" : "down";
    if (t.icon !== iconName) { t.icon = iconName; t.ic.firstChild.replaceWith(S.graphic(iconName)); }
    if (busy) { if (!t.ring.isConnected) t.ic.append(t.ring); t.ring.lastChild.setAttribute("stroke-dashoffset", String(69.12*(1-(pct ?? 12)/100))); }
    else t.ring.remove();
    const label = busy ? (pct !== null ? pct + "%" : phase === "queued" ? "Queued" : "Downloading") : status === "done" ? "Downloaded" : status === "failed" ? "Unavailable" : "Download";
    // Compared with the last English text set, not with the DOM: the DOM holds the translated text.
    if (t.label !== label) { t.label = label; t.tx.textContent = label; }
    const q = status === "ready" && t.row?.best && t.shape !== "rail" ? t.row.best : "";
    if (t.quality !== q) { t.quality = q; t.q.textContent = q; }
    const tip = busy ? job.stage + (pct !== null ? " · " + pct + "%" : "") : status === "done" ? "Already downloaded. Click to open or download again"
      : status === "failed" ? (t.row?.error || "Unavailable") + " · click to try again" : preferences.click === "quick" ? "Download now in the default format · Shift+click to choose" : "Download this video";
    const title = "ClipSaver · " + tip, aria = "ClipSaver: " + (status === "ready" ? "download this video" : label);
    if (t.tip !== title) { t.tip = title; t.btn.title = title; }
    if (t.aria !== aria) { t.aria = aria; t.btn.setAttribute("aria-label", aria); }
    t.btn.setAttribute("aria-expanded", menu?.target === t ? "true" : "false");
    t.btn.classList.toggle("compact", !!opts.compact);
    t.btn.style.setProperty("--alpha", opts.compact ? String(opts.alpha ?? 1) : "1");
    if (opts.size) { t.btn.style.setProperty("--h", opts.size + "px"); t.btn.style.setProperty("--fs", Math.max(12, Math.round(opts.size*0.41)) + "px"); }
    else { t.btn.style.removeProperty("--h"); t.btn.style.removeProperty("--fs"); }
  }
  function hide(t) { t.host.remove(); }
  function spotOf(t, main, card, position) {
    const fresh = t.spot && Date.now() - t.spotAt < 1200 && (!t.spot.node || t.spot.node.isConnected);
    if (!fresh) { t.spot = S.placement(t.v, main, card, position); t.spotAt = Date.now(); }
    return t.spot;
  }
  // Caption color in the vertical column: copies the site's own captions ("27", "Share"). The container
  // is often black even in YouTube's dark theme, which made "Download" invisible.
  function railInk(node) {
    for (const n of node.querySelectorAll("span,div,yt-formatted-string,strong,p")) {
      if (n.children.length || n.closest("[data-sc-ui]") || !/\S/.test(n.textContent) || !S.visible(n)) continue;
      return getComputedStyle(n).color;
    }
    for (let n = node; n && n.nodeType === 1; n = n.parentElement) {
      const bg = getComputedStyle(n).backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (!bg || (bg.length > 3 && bg[3] < 0.5)) continue;
      return (bg[0]*299 + bg[1]*587 + bg[2]*114)/1000 < 128 ? "#f1f1f1" : "#0f0f0f";
    }
    return document.documentElement.hasAttribute("dark") ? "#f1f1f1" : getComputedStyle(node).color;
  }
  function putInline(t, p) {
    setShape(t, p.style === "rail" ? "rail" : p.style);
    if (p.before) { if (p.before.isConnected && t.host.nextSibling !== p.before) p.node.insertBefore(t.host, p.before); }
    else if (p.first) { if (p.node.firstChild !== t.host) p.node.prepend(t.host); }
    else if (t.host.parentNode !== p.node) p.node.append(t.host);
    const color = p.style === "rail" ? railInk(p.node) : "";
    style(t.host,"all:initial!important;display:" + (p.style === "rail" ? "flex" : "inline-flex") + "!important;justify-content:center!important;align-items:center!important;align-self:center!important;flex:0 0 auto!important;position:relative!important;vertical-align:middle!important;pointer-events:auto!important;" + (color ? "--rail-fg:" + color + ";" : ""));
    paint(t);
    const b = t.host.getBoundingClientRect();
    if (!b.width || !b.height || b.bottom < 2 || b.top >= innerHeight || b.right < 2 || b.left >= innerWidth) return false;
    for (let n = t.host.parentElement, depth = 0; n && n !== document.body && depth < 5; n = n.parentElement, depth++) {
      const css = getComputedStyle(n), r = n.getBoundingClientRect();
      if (/hidden|clip|auto|scroll/.test(css.overflowX || "") && (b.left < r.left-2 || b.right > r.right+2)) return false;
      if (/hidden|clip|auto|scroll/.test(css.overflowY || "") && (b.top < r.top-2 || b.bottom > r.bottom+2)) return false;
    }
    return true;
  }
  // A point is free when what lies beneath is the video itself, one of its containers or a non-clickable layer.
  function blocked(x, y, w, h, el) {
    const vb = el.getBoundingClientRect(), vArea = vb.width*vb.height;
    const points = [[x+4,y+4],[x+w-4,y+4],[x+4,y+h-4],[x+w-4,y+h-4],[x+w/2,y+h/2],[x-7,y+h/2],[x+w+7,y+h/2],[x+w/2,y-7],[x+w/2,y+h+7]];
    for (let i = 0; i < points.length; i++) {
      const [px,py] = points[i];
      if (px < 0 || py < 0 || px >= innerWidth || py >= innerHeight) { if (i < 5) return true; continue; }
      const hit = document.elementsFromPoint(px,py).find(n => !n.closest?.("[data-sc-ui]"));
      if (!hit || hit === el || hit.contains(el)) continue;
      const control = hit.closest(interactiveSel);
      if (!control || control.contains(el)) continue;
      const r = control.getBoundingClientRect();
      if (r.width*r.height >= vArea*0.45) continue; // click-to-pause layer
      return true;
    }
    return false;
  }
  function corners(look) {
    const all = ["top-left","top-right","bottom-left","bottom-right"];
    const preferred = all.includes(look.position) ? look.position : "top-left";
    return [preferred, ...all.filter(c => c !== preferred)];
  }
  // Uses the visible part of the video: the button follows scrolling while any of the video is on screen.
  function cornerXY(corner, g, w, h, el) {
    const inset = 10, bottomShown = g.bottom >= g.b.bottom - 1;
    const controlsGap = bottomShown && (el.controls || S.site() || el.closest?.(".html5-video-player,.video-js,.plyr,media-controller")) ? 58 : inset;
    const x = corner.endsWith("right") ? g.right - w - inset : g.left + inset;
    const y = corner.startsWith("bottom") ? g.bottom - h - controlsGap : g.top + inset;
    return {x:Math.round(x), y:Math.round(y)};
  }
  function hovering(t, g) {
    if (Date.now() - pointer.at > 2600) return false;
    const inside = pointer.x >= g.left && pointer.x <= g.right && pointer.y >= g.top && pointer.y <= g.bottom;
    if (inside) return true;
    if (!t.host.isConnected) return false;
    const b = t.host.getBoundingClientRect();
    return pointer.x >= b.left-4 && pointer.x <= b.right+4 && pointer.y >= b.top-4 && pointer.y <= b.bottom+4;
  }
  function putOverlay(t, el, look) {
    if (!el) return false;
    const g = geometry(el), full = document.fullscreenElement, modal = openModal();
    if (modal && !modal.contains(el) || full && !full.contains(el) || full === el) return false;
    if (g.right - g.left < Math.max(96, look.size*3) || g.bottom - g.top < look.size + 24) return false;
    const vis = preferences.visibility, hover = hovering(t, g) || menu?.target === t;
    const active = busyPhases.includes(t.job?.phase) || t.job?.phase === "done" && Date.now() - (t.doneAt || 0) < 9000;
    if (vis === "hover" && !hover && !active) return false;
    if (full && !hover && !active && t.v && !t.v.paused) return false;
    const compact = vis !== "label" && !hover && !active;
    setShape(t, t.kind === "thumb" ? "thumb" : "overlay");
    paint(t, {compact, alpha:look.opacity/100, size:look.size});
    if (t.host.parentNode !== layer()) { style(t.host,"all:initial!important;display:block!important;pointer-events:auto!important;position:fixed!important;left:-9999px!important;top:0!important;"); docLayer.append(t.host); }
    const w = t.btn.offsetWidth || look.size, h = t.btn.offsetHeight || look.size;
    const key = Math.round(g.b.width) + "x" + Math.round(g.b.height) + "|" + w;
    let pos = t.corner ? cornerXY(t.corner, g, w, h, el) : null;
    const moved = pos && (Math.abs(pos.x - t.checkedX) + Math.abs(pos.y - t.checkedY) > 16);
    if (!t.corner || t.cornerKey !== key || Date.now() - t.cornerAt > 900 || moved && blocked(pos.x, pos.y, w, h, el)) {
      t.corner = null; pos = null;
      for (const c of corners(look)) {
        const p = cornerXY(c, g, w, h, el);
        if (!blocked(p.x, p.y, w, h, el)) { t.corner = c; pos = p; break; }
      }
      t.cornerKey = key; t.cornerAt = Date.now();
    }
    if (!t.corner || !pos) return false;
    if (moved || t.checkedX == null) { t.checkedX = pos.x; t.checkedY = pos.y; }
    const {x,y} = pos;
    if (y < g.top - 2 || y + h > g.bottom + 2) return false;
    style(t.host,"all:initial!important;display:block!important;pointer-events:auto!important;position:fixed!important;left:"+x+"px!important;top:"+y+"px!important;");
    return true;
  }
  function shouldShow(t, look) {
    if (!enabled || preferences.visibility === "hidden") return false;
    if (t.row?.hidden || t.row?.status === "excluded") return false;
    if (!t.v) return !!t.key;
    if (barred(t.v) || !rendered(t.v) || geometry(t.v).area <= 0) return false;
    const pending = F.network(location.hostname) && (t.v.readyState >= 1 || t.v.currentSrc);
    return !!(t.key || pending || t.deferred);
  }
  function layout() {
    raf = 0;
    if (!alive()) { teardown(); return; }
    if (frameUrl !== location.href) { navigation(); return; }
    const look = R.appearance(preferences, siteHost || R.hostOf(location.href));
    const current = primaryVideo(), list = [...videos.values()].sort((a,b) => (b.v === current) - (a.v === current));
    if (virtual) list.splice(Math.min(1,list.length), 0, virtual);
    const used = new Set(), shownKeys = new Set();
    for (const t of list) {
      if (t.v && !t.v.isConnected) { if (menu?.target === t) removeMenu(); reset(t); t.controller.abort(); io.unobserve(t.v); sizes.unobserve(t.v); t.host.remove(); videos.delete(t.v); continue; }
      // Video with no source yet: re-evaluate now and then (e.g. a notice covering the page was closed).
      if (t.v && !t.key && !t.timer && Date.now() - (t.probeAt || 0) > 2500 && rendered(t.v)) { t.probeAt = Date.now(); schedule(t, 200); }
      if (!shouldShow(t, look) || t.key && shownKeys.has(t.key)) { hide(t); continue; }
      const main = !t.v || t.v === current && !!canonical();
      const spot = spotOf(t, main, cardOf(t), look.position);
      let placed = false;
      if (spot?.node && !used.has(spot.node)) { placed = putInline(t, spot); if (placed) used.add(spot.node); }
      if (!placed) {
        if (spot?.node && used.has(spot.node)) { hide(t); continue; }
        const surface = t.v || spot?.anchor || null;
        placed = !!surface && !(t.v && S.skipOverlay(t.v)) && putOverlay(t, surface, look);
      }
      t.crowded = !placed;
      if (!placed) hide(t); else if (t.key) shownKeys.add(t.key);
    }
    layoutThumb(look);
    for (const [a,c] of anchors) if (!a.isConnected) { clearTimeout(c.timer); cards.unobserve(a); anchors.delete(a); }
    for (const [rt,obs] of roots) if (rt.host && !rt.host.isConnected) { obs.disconnect(); roots.delete(rt); }
    menu?.place();
  }

  // ---------- Thumbnails ----------
  function layoutThumb(look) {
    if (!thumb) return;
    const a = thumb.anchorEl, now = Date.now();
    const overButton = thumb.host.isConnected && (() => { const b = thumb.host.getBoundingClientRect(); return pointer.x >= b.left-6 && pointer.x <= b.right+6 && pointer.y >= b.top-6 && pointer.y <= b.bottom+6; })();
    if (!enabled || preferences.visibility === "hidden" || !a?.isConnected || !S.visible(a) || (now > thumb.until && !overButton && menu?.target !== thumb)) { thumb.host.remove(); return; }
    const b = a.getBoundingClientRect();
    setShape(thumb, "thumb");
    paint(thumb, {compact:!overButton && menu?.target !== thumb, alpha:1, size:Math.max(28, Math.min(look.size, 34))});
    if (thumb.host.parentNode !== layer()) docLayer.append(thumb.host);
    style(thumb.host,"all:initial!important;display:block!important;pointer-events:auto!important;position:fixed!important;left:"+Math.round(b.left+8)+"px!important;top:"+Math.round(b.top+8)+"px!important;");
  }
  function hoverThumb(e) {
    if (!enabled) return;
    const path = e.composedPath();
    if (thumb && path.includes(thumb.host)) { thumb.until = Date.now() + 1500; return; }
    let a = null, url = "";
    for (const n of path) if (n.localName === "a" && n.href && (url = S.thumbTarget(n))) { a = n; break; }
    // YouTube's automatic preview covers the thumbnail: the right link is the one under the pointer.
    if (!url && S.site() === "youtube") for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const link = el.closest?.("a[href]"); if (link && !link.closest("[data-sc-ui]") && (url = S.thumbTarget(link))) { a = link; break; }
    }
    if (!url) a = path.find(n => n.localName === "a" && n.href) || null;
    if (!url) { if (thumb && thumb.anchorEl && !(a && thumb.anchorEl.contains(a))) { thumb.until = Math.min(thumb.until, Date.now() + 350); setTimeout(layoutSoon, 380); } return; }
    if (!thumb) thumb = makeState(null, "thumb");
    thumb.until = Date.now() + 1e9;
    if (thumb.url !== url) {
      if (menu?.target === thumb) removeMenu();
      thumb.url = url; thumb.anchorEl = a; thumb.id = null; thumb.row = null; thumb.job = null; thumb.sig = "";
      const img = a.querySelector("img");
      thumb.explicitData = F.pageDescriptor(url,{title:(a.getAttribute("title") || a.getAttribute("aria-label") || img?.alt || "").trim(), poster:img?.currentSrc || img?.src || ""});
      if (thumb.explicitData) { thumb.explicitData.referer = location.href; thumb.key = F.identity(url); }
    } else thumb.anchorEl = a;
    layoutSoon();
  }

  // ---------- Menu ----------
  function openFor(t, point = null) {
    if (!enabled || !t || (t.v && barred(t.v))) return false;
    if (menu?.target === t && !point) { removeMenu(); return true; }
    removeMenu();
    const originalRoute = R.routeKey(location.href);
    let identity = "";
    const anchor = () => {
      if (point) return {top:point.y, bottom:point.y, left:point.x, right:point.x};
      if (t.host.isConnected) return t.host.getBoundingClientRect();
      const el = t.v || S.shortSurface(null), b = el?.getBoundingClientRect();
      const x = b ? Math.min(innerWidth-8, b.left+12) : 12, y = b ? Math.max(6, Math.min(innerHeight-40, b.top+12)) : 12;
      return {right:x, left:x, top:y, bottom:y+3};
    };
    async function bound() {
      if (R.routeKey(location.href) !== originalRoute || (t.v && (!t.v.isConnected || barred(t.v)))) throw Error("This player changed. Select the current video.");
      const data = await ensureData(t);
      if (!data) return null;
      const key = F.identity(data.items[0].url); if (identity && identity !== key) throw Error("The post changed. Use the current video's button.");
      identity = key; return data;
    }
    const hint = descriptor(t)?.hint || t.explicitData?.hint || {};
    const active = ClipSaverMenu.open({parent:layer(), anchor, hint, site:siteHost || R.hostOf(location.href),
      async read(force) {
        const data = await bound(); if (!data) { if (t.v) schedule(t,30); return null; }
        const out = await send({op:"inlineInfo", id:t.id, data, route, instance:t.instance, force});
        if (out?.active && !t.id) t.id = out.active;
        return out;
      },
      async start(id, opts) { if (!await bound()) throw Error("The source is changing."); return send({op:"start", id, options:opts}); },
      save:(mode, limit, subs) => send({op:"inlineDefault", mode, limit, subs}),
      cancel:job => send({op:"cancel", job}), reveal:job => send({op:"reveal", job}), openFile:job => send({op:"openFile", job}),
      hide:id => send({op:"hide", id, hidden:true}), thumb:id => send({op:"thumb", id}),
      playhead:t.v ? async () => Number.isFinite(t.v.currentTime) ? Math.round(t.v.currentTime*1000) : null : null,
      closed(focus) { menu = null; if (focus && t.host.isConnected) t.btn.focus({preventScroll:true}); layoutSoon(); }
    });
    active.target = t; menu = active; layoutSoon(); return true;
  }
  async function quick(t) {
    const d = await ensureData(t); if (!d) throw Error("Still identifying this video. Try again in a moment.");
    const reg = await send({op:"register", data:d, visible:true, weak:!t.v, route, instance:t.instance});
    if (!reg.row) throw Error("This video can't be downloaded on this page.");
    t.id = reg.row.id; t.key = t.key || F.identity(d.items[0].url); apply(t, reg.row);
    const res = await send({op:"start", id:t.id, options:null});
    if (!res.added.length) throw Error(res.skipped[0]?.error || "The download couldn't be queued.");
    t.job = {id:res.added[0], media:t.id, phase:"queued", stage:"Queued", percent:null};
    toast("Queued: " + (res.choice || "default format"), false, "Downloading");
    layoutSoon();
  }

  // ---------- Toast ----------
  function hideToast() { toastHost?.remove(); }
  function toast(text, bad = false, lead = "") {
    if (!toastHost) {
      toastHost = element("span"); toastHost.dataset.scUi = "toast";
      const root = toastHost.attachShadow({mode:"closed"}); root.adoptedStyleSheets = [sheet];
      toastHost._box = element("div","toast"); toastHost._box.setAttribute("role","status"); root.append(toastHost._box); translate(root);
    }
    const box = toastHost._box; box.className = "toast" + (bad ? " bad" : "");
    box.replaceChildren(element("b", "", bad ? "ClipSaver" : lead || "ClipSaver"), document.createTextNode(text));
    style(toastHost,"all:initial!important;display:block!important;position:fixed!important;left:50%!important;bottom:28px!important;transform:translateX(-50%)!important;pointer-events:none!important;");
    layer().append(toastHost);
    clearTimeout(toastHost._timer); toastHost._timer = setTimeout(hideToast, bad ? 6000 : 3600);
  }

  // ---------- Detection ----------
  const io = new IntersectionObserver(entries => { for (const e of entries) { const t = videos.get(e.target); if (t) schedule(t, e.isIntersecting ? 180 : 80); } layoutSoon(); }, {threshold:[0,.05,.5]});
  const sizes = new ResizeObserver(entries => { for (const e of entries) { const t = videos.get(e.target); if (t) schedule(t); } layoutSoon(); });
  function track(v) {
    if (videos.has(v)) return;
    const t = makeState(v); videos.set(v,t); io.observe(v); sizes.observe(v);
    const opts = {signal:t.controller.signal};
    v.addEventListener("encrypted", e => { if (e.isTrusted) { encrypted.add(v); reset(t,true); } }, opts);
    v.addEventListener("emptied", () => { encrypted.delete(v); t.mediaRequests = []; t.resourceSince = Date.now(); schedule(t,0); }, opts);
    for (const event of ["loadedmetadata","durationchange","playing","loadeddata","canplay"]) v.addEventListener(event, () => schedule(t,55), opts);
    for (const event of ["play","pause"]) v.addEventListener(event, layoutSoon, opts);
    schedule(t,110);
  }
  const cards = new IntersectionObserver(entries => {
    for (const e of entries) {
      const a = e.target, c = anchors.get(a); if (!c) continue; clearTimeout(c.timer);
      if (!e.isIntersecting) continue;
      c.timer = setTimeout(() => { if (enabled && a.isConnected && geometry(a).area > 0) void scanCard(a,c).catch(() => {}); }, 170);
    }
  }, {threshold:.01});
  // Posts seen in the feed join the panel list without querying yt-dlp until they are used.
  async function scanCard(a, c) {
    if (!enabled || canonical() || document.hidden) return;
    const url = S.videoLink(a);
    if (!url || c.seen === route + "|" + url) return;
    const image = a.querySelector("img"), data = F.pageDescriptor(url,{title:a.getAttribute("aria-label") || image?.alt || "", poster:image?.currentSrc || image?.src || ""});
    if (!data) return;
    c.seen = route + "|" + url;
    try { const out = await send({op:"register", route, data:{...data, referer:location.href}, visible:false, weak:true, instance:c.id}); c.row = out.row?.id; }
    catch { c.seen = ""; }
  }
  function watchAnchor(a) {
    if (anchors.has(a)) return;
    if (!S.site() || canonical() || !a.matches(linkSelector)) return;
    if (!a.querySelector("img,video,time,svg[aria-label]")) return;
    const c = {id:"a"+(++serial), seen:"", timer:0}; anchors.set(a,c); cards.observe(a);
  }
  function visit(node) {
    if (node.nodeType === 1 && node.closest("[data-sc-ui]")) return;
    if (node.localName === "video") track(node);
    if (node.localName === "a") watchAnchor(node);
    else if (node.nodeType === 1) { const parentLink = node.closest("a[href]"); if (parentLink) watchAnchor(parentLink); }
    if (node.shadowRoot) observe(node.shadowRoot);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT);
    for (let el = walker.nextNode(); el; el = walker.nextNode()) {
      if (el.hasAttribute("data-sc-ui")) continue;
      if (el.localName === "video") track(el); else if (el.localName === "a") watchAnchor(el);
      if (el.shadowRoot) observe(el.shadowRoot);
    }
  }
  function observe(rt) {
    if (roots.has(rt)) return;
    const obs = new MutationObserver(records => {
      let changed = false;
      for (const m of records) {
        if (m.target.nodeType === 1 && m.target.closest("[data-sc-ui]")) continue;
        if (m.type === "attributes") {
          const v = m.target.closest("video"); if (v && videos.has(v)) schedule(videos.get(v),40);
          if (m.target.localName === "a") { watchAnchor(m.target); const c = anchors.get(m.target); if (c && geometry(m.target).area) void scanCard(m.target,c).catch(() => {}); }
          changed = true; continue;
        }
        for (const n of m.addedNodes) if (n.nodeType === 1 && !n.hasAttribute("data-sc-ui")) { visit(n); changed = true; }
        if ([...m.removedNodes].some(n => n.nodeType === 1 && !n.hasAttribute("data-sc-ui"))) changed = true;
        // The site redrew the bar and took the button with it: put it back shortly (with some slack, if it keeps doing so).
        else if (!readdTimer && [...m.removedNodes].some(n => n.nodeType === 1 && n.dataset?.scUi === "button")) readdTimer = setTimeout(() => { readdTimer = 0; layoutSoon(); }, 350);
      }
      if (changed) {
        if (!refreshTimer) refreshTimer = setTimeout(() => { refreshTimer = 0; for (const t of videos.values()) { t.spot = null; schedule(t,75); } if (virtual) { virtual.spot = null; schedule(virtual,75); } }, 160);
        layoutSoon();
      }
    });
    roots.set(rt,obs); obs.observe(rt,{subtree:true,childList:true,attributes:true,attributeFilter:["src","poster","href","data-id","data-urn","data-sources","data-shortcode","data-permalink","componentkey","data-media-id","data-ig-media-id","data-media-pk","video-id","data-video-id","data-item-id"]}); visit(rt);
  }
  function removeMenu() { if (menu) menu.close(false); }
  function atPoint(e) {
    const path = e.composedPath(), direct = path.find(el => videos.has(el)); if (direct) return videos.get(direct);
    const point = [...videos.values()].filter(t => {
      if (!rendered(t.v) || barred(t.v)) return false; const g = geometry(t.v);
      return e.clientX >= g.left && e.clientX <= g.right && e.clientY >= g.top && e.clientY <= g.bottom;
    });
    return point.find(t => cardOf(t)?.contains(e.target)) || (point.length === 1 && document.elementsFromPoint(e.clientX,e.clientY).includes(point[0].v) ? point[0] : null);
  }
  // Right-click never opens anything from ClipSaver: the site's menu and Chrome's menu show up as usual
  // (on YouTube, for example, "Open link in new tab"). This only records which video was under the pointer,
  // for ClipSaver's item in Chrome's context menu, in case the user picks that item.
  addEventListener("contextmenu", e => {
    if (!e.isTrusted || !enabled) return;
    const t = atPoint(e); lastContext = null; if (!t) return;
    if (barred(t.v)) { lastContext = {excluded:true, at:Date.now()}; return; }
    lastContext = {target:t, at:Date.now(), url:location.href, point:{x:e.clientX, y:e.clientY}};
  }, {capture:true, passive:true, ...listen});
  addEventListener("pointerdown", e => {
    // Only a real click closes the menu: the automatic "Copy link" also fires events on the page.
    if (e.isTrusted && menu && !e.composedPath().includes(menu.host) && !e.composedPath().includes(menu.target.host)) removeMenu();
  }, {capture:true, ...listen});
  addEventListener("pointermove", e => {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.at = Date.now();
    if (videos.size || thumb) layoutSoon();
    clearTimeout(idleTimer); idleTimer = setTimeout(layoutSoon, 2700);
  }, {passive:true, ...listen});
  addEventListener("pointerover", hoverThumb, {passive:true, ...listen});
  addEventListener("pointerout", e => { if (!e.relatedTarget) { pointer.at = 0; if (thumb) thumb.until = 0; layoutSoon(); } }, {passive:true, ...listen});

  function currentStreams() { return performance.getEntriesByType("resource").filter(e => /\.(?:m3u8|mpd)(?:[?#]|$)/i.test(e.name) && performance.now()-e.startTime < 120000).slice(-12).map(e => e.name); }
  function rescan() {
    if (discovery) return discovery;
    const round = epoch;
    const work = (async () => {
      const hello = await send({op:"hello", frame:location.href});
      if (round !== epoch) return;
      enabled = !hello.blocked; route = hello.page; preferences = hello.prefs; siteHost = hello.site;
      if (!enabled) { for (const t of videos.values()) reset(t); if (virtual) reset(virtual); docLayer.remove(); removeMenu(); return; }
      streams = [...new Set([...hello.streams, ...currentStreams()])].slice(-24);
      if (roots.has(document)) visit(document); else observe(document);
      if (frameUrl !== location.href) { navigation(); return; }
      // <head> metadata only describes the loaded URL: during in-app (SPA) navigation it goes stale.
      if (S.site() !== "youtube" && R.routeKey(location.href) === R.routeKey(firstUrl)) for (const data of F.publishedMedia()) {
        if (!document.hidden) void send({op:"register", route, data, visible:true, weak:true, instance:"meta"}).catch(() => {});
      }
      if (S.site() === "youtube" && canonical() && (location.pathname === "/watch" || location.pathname.startsWith("/shorts/"))) {
        if (!virtual) virtual = makeState(null); schedule(virtual,0);
      } else if (virtual) { reset(virtual); virtual = null; }
      for (const t of videos.values()) schedule(t,35);
      for (const [a,c] of anchors) if (geometry(a).area) void scanCard(a,c).catch(() => {});
      layoutSoon();
    })();
    discovery = work;
    work.then(() => { if (discovery === work) discovery = null; }, () => { if (discovery === work) discovery = null; }); return work;
  }
  function navigation() {
    if (dead) return;
    const changed = frameUrl !== location.href;
    if (changed) {
      frameUrl = location.href; epoch++; discovery = null; lastContext = null; streams = []; removeMenu();
      for (const t of videos.values()) { reset(t); t.resolved = null; t.spot = null; }
      if (virtual) reset(virtual); if (thumb) { thumb.host.remove(); thumb = null; }
    }
    void rescan().catch(() => {});
  }
  function pickTarget(m) {
    let t = m.from === "context" && lastContext?.url === location.href && Date.now() - lastContext.at < 90000 ? lastContext.target : null;
    if (!t?.v?.isConnected) t = null;
    if (!t && m.id) t = [...videos.values(), virtual].find(x => x && x.id === m.id) || null;
    const media = R.publicUrl(m.src);
    if (!t && media) t = [...videos.values()].find(x => x.v.isConnected && !barred(x.v) && [x.v.currentSrc, x.v.src, ...[...x.v.querySelectorAll("source[src]")].map(s => s.src)].includes(media));
    if (!t && (m.from !== "context" || !media)) t = videos.get(primaryVideo()) || virtual;
    if (!t) {
      const d = media && !F.fragment(media) ? {items:[{url:media, kind:"player"}], hint:{title:document.title}, referer:location.href} : F.pageDescriptor(location.href,{title:document.title});
      if (d) { t = makeState(null); t.explicitData = d; t.key = F.identity(d.items[0].url); }
    }
    return t;
  }
  // Diagnostics (Help in the extension icon's popup): structure around the videos, to adjust the extension when a site changes.
  async function diagnostics() {
    const brief = n => n ? (n.localName + (n.id ? "#" + n.id : "") + (typeof n.className === "string" && n.className.trim() ? "." + n.className.trim().split(/\s+/).slice(0,4).join(".") : "")).slice(0,160) : null;
    const attrs = n => { const o = {}; for (const a of n.attributes) if (!/^(class|id|style|src|srcset|d|viewbox|xmlns|width|height)$/i.test(a.name)) o[a.name] = a.value.slice(0,160); return o; };
    const list = [];
    for (const v of [...document.querySelectorAll("video")].slice(0, 10)) {
      const t = videos.get(v), b = v.getBoundingClientRect(), card = S.owner(v), scope = card || v.parentElement || v, trig = S.menuTrigger(card);
      const chain = []; for (let n = v, i = 0; n && n !== document.documentElement && i < 24; n = n.parentElement, i++) chain.push([brief(n), attrs(n)]);
      let react = [];
      if (["linkedin","instagram","facebook"].includes(S.site())) {
        const token = "sc" + Math.random().toString(36).slice(2, 12); v.setAttribute("data-sc-probe", token);
        try { react = (await send({op:"pageIdentity", token, site:S.site()}))?.candidates || []; } catch (e) { react = ["error: " + e.message]; } finally { v.removeAttribute("data-sc-probe"); }
      }
      let data = null; try { data = t ? descriptor(t) : null; } catch (e) { data = String(e); }
      list.push({rect:[b.x,b.y,b.width,b.height].map(Math.round), src:(v.currentSrc || "").slice(0,90), paused:v.paused, rendered:rendered(v), barred:barred(v), card:brief(card),
        state:t ? {key:t.key, status:t.row?.status, error:t.row?.error, deferred:t.deferred, crowded:t.crowded, shape:t.shape, placed:t.host.isConnected, spot:t.spot ? (t.spot.style || "anchor") : null} : "no state",
        data, react, menuTrigger:trig ? [brief(trig), trig.getAttribute("aria-label")] : null, placement:(() => { try { const p = S.placement(v, v === primaryVideo(), card, "auto"); return p && {node:brief(p.node || p.anchor), style:p.style || "anchor"}; } catch (e) { return String(e); } })(),
        labels:[...scope.querySelectorAll("button[aria-label],[role=button][aria-label],a[aria-label]")].slice(0,40).map(x => x.getAttribute("aria-label").slice(0,90)),
        links:[...new Set([...scope.querySelectorAll("a[href]")].map(a => a.getAttribute("href").slice(0,180)))].slice(0,40),
        dataAttrs:[...new Set([...scope.querySelectorAll("*")].slice(0,4000).flatMap(n => [...n.attributes].filter(a => a.name.startsWith("data-") && !a.name.startsWith("data-sc")).map(a => a.name + "=" + a.value.slice(0,140))))].slice(0,100),
        chain});
    }
    return {url:location.href, title:document.title.slice(0,140), size:[innerWidth, innerHeight], modal:!!openModal(), state:globalThis.__clipSaver.state(), videos:list};
  }
  chrome.runtime.onMessage.addListener((m, s, reply) => {
    if (dead || s.id !== chrome.runtime.id) return;
    if (m.op === "diagnose") { diagnostics().then(reply, e => reply({error:String(e)})); return true; }
    if (m.op === "scanNow") { if (frameUrl !== location.href) navigation(); rescan().then(() => reply({scanned:true}), () => reply({scanned:false})); return true; }
    // The app was turned off in Toolbelt: remove buttons, menus and observers from this page.
    if (m.op === "hub.disable") { if (m.app === "clipsaver") teardown(); return; }
    if (m.op === "settingsChanged") { preferences = m.prefs; for (const t of videos.values()) t.spot = null; layoutSoon(); navigation(); return; }
    if (m.op === "rescan") { navigation(); return; }
    if (m.op === "showInline" || m.op === "quickPrimary") {
      if (!enabled || document.hidden || m.from === "context" && lastContext?.excluded) { reply({opened:false}); return; }
      const t = pickTarget(m);
      if (!t) { reply({opened:false}); return; }
      if (m.op === "quickPrimary") { quick(t).then(() => reply({opened:true}), e => { toast(e.message, true); reply({opened:true, error:e.message}); }); return true; }
      const point = m.from === "context" && lastContext?.point ? lastContext.point : null;
      reply({opened:openFor(t, point)}); return;
    }
    if (m.op === "streamAvailable" && enabled) {
      streams = [...new Set([...streams, m.url])].slice(-24);
      const loaded = [...videos.values()].filter(t => t.v.isConnected && (t.v.currentSrc || t.v.getAttribute("src")));
      if (m.mediaRequest && loaded.length === 1 && !document.querySelector("audio[src],audio source[src]")) {
        const t = loaded[0];
        if (!barred(t.v) && geometry(t.v).area > 0 && Date.now() - (t.resourceSince || 0) < 12000) t.mediaRequests = [...new Set([...(t.mediaRequests || []), m.url])].slice(-5);
      }
      for (const t of videos.values()) schedule(t,100); return;
    }
    const tracked = [...videos.values(), virtual, thumb].filter(Boolean);
    if (m.op === "mediaUpdate") { latest.set(m.row.id, m.row); if (latest.size > 350) latest.delete(latest.keys().next().value); for (const t of tracked) if (t.id === m.row.id) apply(t, m.row); }
    if (m.op === "jobUpdate") {
      menu?.paint(m.job);
      for (const t of tracked) if (t.id === m.job.media) {
        if (m.job.phase === "done" && t.job?.phase !== "done") { t.doneAt = Date.now(); setTimeout(layoutSoon, 9100); }
        t.job = m.job; layoutSoon();
      }
    }
    if (m.op === "playhead") { const t = [...videos.values()].find(x => x.id === m.id && freshState(x)); reply(t && Number.isFinite(t.v.currentTime) ? {ms:Math.round(t.v.currentTime*1000), playing:!t.v.paused} : null); }
  });
  function teardown() {
    if (dead) return; dead = true;
    life.abort(); io.disconnect(); sizes.disconnect(); cards.disconnect();
    for (const obs of roots.values()) obs.disconnect();
    for (const t of videos.values()) { t.controller.abort(); stopTimer(t); t.host.remove(); }
    virtual?.host.remove(); thumb?.host.remove(); menu?.host.remove(); toastHost?.remove(); docLayer.remove();
    if (raf) cancelAnimationFrame(raf);
  }
  // Diagnostics from the Chrome console (extension context): __clipSaver.state()
  globalThis.__clipSaver.state = () => ({enabled, route, visibility:preferences.visibility, videos:[...videos.values()].map(t => ({key:t.key, id:t.id, status:t.row?.status,
    crowded:t.crowded, deferred:t.deferred, shape:t.shape, placed:t.host.isConnected, spot:t.spot ? (t.spot.style || "anchor") : null}))});
  // Leftovers from a previous version of the extension on this page.
  for (const old of document.querySelectorAll("[data-sc-ui]")) old.remove();
  addEventListener("scroll", () => { if (videos.size || virtual || menu || thumb) layoutSoon(); }, {capture:true, passive:true, ...listen});
  addEventListener("resize", layoutSoon, listen); document.addEventListener("fullscreenchange", layoutSoon, listen);
  for (const event of ["pageshow","popstate","hashchange","yt-navigate-finish"]) addEventListener(event, navigation, listen);
  document.addEventListener("DOMContentLoaded", navigation, {once:true, ...listen});
  globalThis.navigation?.addEventListener("currententrychange", navigation, listen);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) navigation(); else for (const t of videos.values()) schedule(t,0); }, listen);
  void rescan().catch(() => {});
})();
