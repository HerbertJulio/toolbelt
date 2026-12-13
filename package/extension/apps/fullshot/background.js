// FullShot service worker code. It captures a whole page: it scrolls the page one screen at a time, takes a
// screenshot of each screen (chrome.tabs.captureVisibleTab) and stitches the pieces on an OffscreenCanvas.
// The finished PNG images go into this extension's IndexedDB ("fullshot" database), and result.html shows them.
// Nothing leaves the computer. It runs inside Toolbelt's service worker: keep everything inside this function.
(() => {
  "use strict";
  const APP = "fullshot";
  const PAGES = chrome.runtime.getURL("apps/fullshot/");
  const JOB = "fullshot/job";        // chrome.storage.session: the progress the popup shows
  const DB = "fullshot", STORE = "captures";
  const KEEP = 5;                    // captures kept in IndexedDB; older ones are deleted
  const SHOT_GAP = 600;              // ms between screenshots: Chrome allows about 2 per second
  const PART_HEIGHT = 16000;         // image px: a taller image is split into several (canvas size limits)
  const PART_AREA = 36e6;            // image px per image, to keep memory use reasonable
  const MAX_WIDTH = 8000;            // image px
  const MAX_PAGE = 60000;            // CSS px: longer pages (endless feeds) are cut here

  const TEXT = {
    restricted: "Chrome does not let extensions capture this page (Chrome pages, the Web Store and other browser pages).",
    pdf: "PDF files can't be captured. Use the download button of Chrome's PDF viewer instead.",
    access: "Chrome did not allow the capture. Click the Toolbelt button on the page you want, then try again.",
    switched: "The capture stopped because you switched tabs. Keep the page in front and try again.",
    changed: "The page changed during the capture. Try again.",
    closed: "The tab was closed.",
    hidden: "Keep the window open and the page in front until the capture ends.",
    stopped: "Capture stopped.",
    busy: "A capture is already running.",
    failed: "The capture failed. Reload the page and try again."
  };

  let job = null;     // the running capture: {tabId, stop}
  let lastShot = 0;

  Hub.register(APP, {
    enable() {},
    disable({reason}) {
      if (job) job.stop = true;
      void chrome.storage.session.remove(JOB).catch(() => {});
      // Turned off by the user: the saved captures go too.
      if (reason === "user") indexedDB.deleteDatabase(DB);
    },
    busy: () => !!job
  });

  chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".")) return;      // another app's message
    if (s.id !== chrome.runtime.id || !String(s.url).startsWith(PAGES)) return; // only this app's own pages
    (async () => {
      await Hub.ready;
      if (!Hub.isEnabled(APP)) return respond({ok:false, error:"The app is turned off."});
      if (m.op === APP + ".stop") { if (job) job.stop = true; return respond({ok:true}); }
      if (m.op !== APP + ".capture") return respond({ok:false, error:"Unknown operation."});
      if (job) return respond({ok:false, error:TEXT.busy});
      const tab = await chrome.tabs.get(Number(m.tabId)).catch(() => null);
      if (!tab) return respond({ok:false, error:TEXT.closed});
      respond({ok:true});
      void run(tab, m.mode === "visible" ? "visible" : "full");
    })();
    return true;
  });

  // ---------- One capture, start to end ----------
  async function run(tab, mode) {
    job = {tabId:tab.id, stop:false};
    const state = {state:"running", tabId:tab.id, mode, done:0, total:1, at:Date.now()};
    const report = extra => chrome.storage.session.set({[JOB]:Object.assign(state, extra)}).catch(() => {});
    await report({});
    try {
      const record = await capture(tab, mode, report);
      await report({state:"saving"});
      await save(record);
      await chrome.tabs.create({url:PAGES + "result.html?id=" + record.id, index:tab.index + 1, openerTabId:tab.id, windowId:tab.windowId});
      await report({state:"done"});
    } catch (e) {
      const error = Object.values(TEXT).includes(e?.message) ? e.message : TEXT.failed;
      if (error === TEXT.failed) console.error("FullShot:", e);
      await report({state:"error", error});
      if (error !== TEXT.stopped && !await popupOpen()) {
        chrome.notifications.create(APP + "/error", {type:"basic", iconUrl:Hub.url("apps/fullshot/icon-128.png"), priority:0,
          title:"FullShot", message:HubI18n.t(error)}).catch?.(() => {});
      }
    } finally {
      job = null;
      Hub.idle();
    }
  }

  async function popupOpen() {
    try { return (await chrome.runtime.getContexts({contextTypes:["POPUP"]})).some(c => String(c.documentUrl).startsWith(PAGES)); }
    catch { return false; }
  }

  async function capture(tab, mode, report) {
    const tabId = tab.id, windowId = tab.windowId;
    let info;
    try { info = await inject(tabId, "prepare"); }
    catch (e) { throw Error(/No tab with id/i.test(e.message) ? TEXT.closed : TEXT.restricted); }
    if (!info) throw Error(TEXT.restricted);
    if (info.pdf) throw Error(TEXT.pdf);

    try {
      const notes = []; // [text] or [text, n]
      const visible = mode === "visible" || !info.max;
      if (mode === "full" && !info.max) notes.push(["This page does not scroll, so only the visible part was captured."]);
      if (!visible && info.box) notes.push(["This page scrolls inside a box, so FullShot captured that box."]);
      if (!visible) { // a quick pass down the page first: lazy parts load, and the page may grow
        const warm = await inject(tabId, "warm", {limit:MAX_PAGE}).catch(() => null);
        if (warm?.max > info.max) info.max = warm.max;
      }
      // In "visible" mode the crop is the whole viewport (without scroll bars) and nothing scrolls.
      const crop = visible ? {x:0, y:0, w:info.view.w, h:info.view.h} : info.crop;
      let total = visible ? crop.h : info.max + crop.h; // height of the result, in CSS px
      const cut = total > MAX_PAGE;
      if (cut) total = MAX_PAGE;
      const steps = Math.ceil(total / crop.h);
      await report({total:steps});

      let image = null, covered = 0;
      for (let step = 0; covered < total - 0.5; step++) {
        if (job.stop) throw Error(TEXT.stopped);
        let at = 0;
        if (!visible) {
          const top = Math.min(covered, info.max);
          const r = await inject(tabId, "shoot", {top, first:step === 0, last:top + crop.h >= total}).catch(() => null);
          if (!r || r.lost) throw Error(TEXT.changed);
          at = r.top;
        }
        if (job.stop) throw Error(TEXT.stopped);
        const bitmap = await grab(tabId, windowId);
        try {
          image ||= new Stitch(crop, total, bitmap.width / info.innerWidth);
          // CSS sizes are rounded (a 922 px tall screen at 125% is 737.6 CSS px, reported as 738): the rows a
          // screenshot really holds come from its own height.
          const shown = Math.min(crop.h, bitmap.height / image.ratio - crop.y);
          // Rows of the result this screen adds: from what is already covered to the bottom of the screen.
          const from = Math.max(covered, at), to = Math.min(at + shown, total);
          if (to <= covered) break; // the page did not scroll any further
          image.draw(bitmap, at, from, to);
          covered = to;
        } finally { bitmap.close(); }
        await image.flush(covered);
        await report({done:step + 1, total:Math.max(steps, step + 1)});
      }
      await report({state:"stitching"});
      const parts = await image.finish(covered);
      if (image.reduced) notes.push(["The page is very long, so it was captured at a lower resolution."]);
      // Notes are English text (translated on the result page); {n} is filled in there, in the user's number format.
      if (parts.length > 1) notes.push(["The page is very long, so it was split into {n} images.", parts.length]);
      if (cut) notes.push(["The page is very long: only the first {n} pixels were captured.", MAX_PAGE]);
      let host = "";
      try { host = new URL(tab.url).hostname; } catch {}
      return {id:Date.now(), at:Date.now(), url:tab.url || "", title:tab.title || "", host, mode,
        width:image.width, height:parts.reduce((h, p) => h + p.height, 0), scale:image.scale, parts, notes};
    } finally {
      await inject(tabId, "restore").catch(() => {});
    }
  }

  // ---------- Screenshots ----------
  // captureVisibleTab takes whatever tab is in front: check before and after, so another tab never gets in.
  async function inFront(tabId, windowId) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw Error(TEXT.closed);
    if (!tab.active || tab.windowId !== windowId) throw Error(TEXT.switched);
  }
  async function grab(tabId, windowId) {
    for (let attempt = 0; ; attempt++) {
      const wait = lastShot + SHOT_GAP - Date.now();
      if (wait > 0) await sleep(wait);
      await inFront(tabId, windowId);
      try {
        const url = await chrome.tabs.captureVisibleTab(windowId, {format:"png"});
        lastShot = Date.now();
        await inFront(tabId, windowId);
        return await createImageBitmap(dataToBlob(url));
      } catch (e) {
        lastShot = Date.now();
        if (Object.values(TEXT).includes(e?.message)) throw e;
        const text = String(e?.message || e);
        if (/MAX_CAPTURE|quota/i.test(text) && attempt < 3) { await sleep(1000); continue; }
        await inFront(tabId, windowId); // a refused capture often means another tab came to the front
        if (/activeTab|all_urls|permission/i.test(text)) throw Error(TEXT.access);
        if (/No tab|No window/i.test(text)) throw Error(TEXT.closed);
        if (/invisible|not visible|minimized/i.test(text)) throw Error(TEXT.hidden);
        throw e;
      }
    }
  }
  function dataToBlob(url) {
    const comma = url.indexOf(","), bin = atob(url.slice(comma + 1)), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], {type:"image/png"});
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---------- Stitching ----------
  // Rows are in CSS px of the page ("result rows"); the screenshot has `ratio` device px per CSS px and the
  // result has `scale` image px per CSS px. Results taller than PART_HEIGHT go into several images.
  class Stitch {
    constructor(crop, total, ratio) {
      this.crop = crop; this.ratio = ratio;
      let scale = Math.min(ratio, MAX_WIDTH / crop.w);
      // Long page on a high-density screen: lower the resolution (not below 1) so it fits in one image.
      if (total * scale > PART_HEIGHT && scale > 1) scale = Math.max(1, PART_HEIGHT / total);
      this.reduced = scale < ratio * 0.99 && ratio > 1;
      this.scale = scale;
      this.width = Math.max(1, Math.round(crop.w * scale));
      this.height = Math.max(1, Math.round(total * scale));
      this.partHeight = Math.min(PART_HEIGHT, Math.floor(PART_AREA / this.width));
      this.open = new Map(); // part index -> OffscreenCanvas
      this.done = [];        // finished parts: {blob, width, height}
    }
    canvas(index) {
      let c = this.open.get(index);
      if (!c) {
        c = new OffscreenCanvas(this.width, Math.min(this.partHeight, this.height - index * this.partHeight));
        const g = c.getContext("2d");
        g.imageSmoothingQuality = "high";
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        this.open.set(index, c);
      }
      return c;
    }
    // Copies result rows [from, to) from a screenshot taken with the crop's top at result row `at`.
    draw(bitmap, at, from, to) {
      const {crop, ratio, scale, partHeight: ph} = this;
      const dy0 = Math.round(from * scale), dy1 = Math.min(this.height, Math.round(to * scale));
      if (dy1 <= dy0) return;
      const sy0 = (crop.y + from - at) * ratio, k = (to - from) * ratio / (dy1 - dy0);
      for (let p = Math.floor(dy0 / ph); p * ph < dy1; p++) {
        const p0 = Math.max(dy0, p * ph), p1 = Math.min(dy1, (p + 1) * ph);
        if (p1 <= p0) continue;
        this.canvas(p).getContext("2d").drawImage(bitmap, crop.x * ratio, sy0 + (p0 - dy0) * k, crop.w * ratio, (p1 - p0) * k,
          0, p0 - p * ph, this.width, p1 - p0);
      }
    }
    // Encodes the parts that are complete, so only one or two big canvases live in memory at a time.
    async flush(covered) {
      const edge = Math.round(covered * this.scale);
      for (const [index, c] of [...this.open].sort((a, b) => a[0] - b[0])) {
        if (index * this.partHeight + c.height > edge) break;
        await this.close(index, c.height);
      }
    }
    async close(index, height) {
      let c = this.open.get(index);
      this.open.delete(index);
      if (height < c.height) { // the page ended earlier than measured: drop the empty rows
        const smaller = new OffscreenCanvas(c.width, Math.max(1, height));
        smaller.getContext("2d").drawImage(c, 0, 0);
        c = smaller;
      }
      this.done[index] = {blob:await c.convertToBlob({type:"image/png"}), width:c.width, height:c.height};
    }
    async finish(covered) {
      const edge = Math.min(this.height, Math.round(covered * this.scale));
      for (const index of [...this.open.keys()].sort((a, b) => a - b)) {
        const height = edge - index * this.partHeight;
        if (height > 0) await this.close(index, height); else this.open.delete(index);
      }
      return this.done.filter(Boolean);
    }
  }

  // ---------- Storage (IndexedDB of the extension; result.js reads it) ----------
  function openDb() {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, {keyPath:"id"});
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function save(record) {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite"), store = tx.objectStore(STORE);
        store.put(record);
        // Keys come sorted (oldest first): keep only the newest KEEP captures.
        store.getAllKeys().onsuccess = e => { for (const key of e.target.result.slice(0, -KEEP)) store.delete(key); };
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error || Error("IndexedDB"));
      });
    } finally { db.close(); }
  }

  // ---------- Page side ----------
  async function inject(tabId, command, arg = null) {
    const [r] = await chrome.scripting.executeScript({target:{tabId}, func:pageAgent, args:[command, arg]});
    return r?.result;
  }

  // Runs inside the captured page, in the extension's isolated world. It must be one self-contained function
  // (executeScript sends its source); between calls its state lives in globalThis.__fullshot.
  //   prepare: measure the viewport and find what scrolls (the page, or a large inner box).
  //   warm:    scroll down the page once, quickly, so lazy images and sections start loading.
  //   shoot:   scroll, hide fixed bars and make sticky boxes static (so they don't repeat), wait for images.
  //   restore: put back the scroll position and every element it changed.
  async function pageAgent(command, arg) {
    const doc = document, root = doc.scrollingElement || doc.documentElement;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const frames = () => new Promise(r => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 250); });
    let S = globalThis.__fullshot;
    if (command === "restore") { S?.restore(); return true; }

    if (command === "prepare") {
      S?.restore();
      if (doc.contentType === "application/pdf") return {pdf:true};
      const vw = root.clientWidth, vh = root.clientHeight; // viewport without scroll bars
      const pageMax = Math.max(0, root.scrollHeight - vh);
      let box = null, crop = {x:0, y:0, w:vw, h:vh}, max = pageMax;
      // The page itself barely scrolls: look for a large inner box that does (web apps, docs sites).
      if (pageMax < vh / 2 && doc.body) {
        let best = vw * vh * 0.2;
        const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT);
        for (let el = walker.nextNode(); el; el = walker.nextNode()) {
          if (el.clientHeight < 100 || el.scrollHeight - el.clientHeight < Math.max(40, pageMax + 40)) continue;
          if (!/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)) continue;
          const r = el.getBoundingClientRect();
          const area = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
          if (area > best) { best = area; box = el; }
        }
      }
      if (box) {
        const r = box.getBoundingClientRect(), left = r.left + box.clientLeft, top = r.top + box.clientTop;
        const x0 = Math.max(0, left), y0 = Math.max(0, top);
        crop = {x:x0, y:y0, w:Math.min(vw, left + box.clientWidth) - x0, h:Math.min(vh, top + box.clientHeight) - y0};
        max = box.scrollHeight - box.clientHeight;
      }
      // element -> its own inline styles we changed, to put back: hidden fixed bars, and sticky boxes made static
      const hidden = new Map(), pinned = new Map();
      S = globalThis.__fullshot = {
        box, crop, hidden, pinned, gone:new Set(), x:scrollX, y:scrollY, top:box ? box.scrollTop : 0, timer:0,
        // If the extension stops talking (service worker stopped), the page puts itself back after 30 s.
        arm() { clearTimeout(this.timer); this.timer = setTimeout(() => this.restore(), 30000); },
        save: (el, names) => names.map(n => [n, el.style.getPropertyValue(n), el.style.getPropertyPriority(n)]),
        put(el, saved) {
          for (const [name, value, priority] of saved) {
            if (value) el.style.setProperty(name, value, priority); else el.style.removeProperty(name);
          }
        },
        restore() {
          clearTimeout(this.timer);
          for (const map of [hidden, pinned]) { for (const [el, saved] of map) this.put(el, saved); map.clear(); }
          box?.scrollTo({top:this.top, behavior:"instant"});
          scrollTo({left:this.x, top:this.y, behavior:"instant"});
          if (globalThis.__fullshot === this) delete globalThis.__fullshot;
        }
      };
      S.arm();
      return {innerWidth, view:{w:vw, h:vh}, crop, max:Math.max(0, max), box:!!box};
    }

    if (!S) return {lost:true}; // the page was reloaded or replaced
    S.arm();
    const {box, crop, hidden, pinned, gone} = S;
    const go = top => box ? box.scrollTo({top, behavior:"instant"}) : scrollTo({left:S.x, top, behavior:"instant"});
    if (command === "warm") {
      const max = () => Math.max(0, box ? box.scrollHeight - box.clientHeight : root.scrollHeight - root.clientHeight);
      const end = Date.now() + 8000;
      for (let y = crop.h; y < Math.min(max() + crop.h, arg.limit) && Date.now() < end; y += crop.h) { go(y); await sleep(120); }
      go(0);
      await sleep(300);
      return {max:max()};
    }
    if (command !== "shoot") return null;
    go(arg.top);
    await frames();
    await sleep(80); // scroll handlers, sticky headers and lazy loaders react

    // Things that stay on screen while scrolling would repeat in every screenshot.
    // - Sticky boxes become static: they scroll with the page and show once, where they belong.
    // - Fixed bars and sidebars get hidden: top ones (and tall sidebars) show only in the first screen, bottom
    //   ones only in the last. Full-screen backgrounds stay.
    const vh = innerHeight, want = new Set(), pinnedBefore = pinned.size;
    // Every element, also inside shadow roots (closed ones only on custom elements, to keep this fast).
    function* elements(top) {
      const walker = doc.createTreeWalker(top, NodeFilter.SHOW_ELEMENT);
      for (let el = walker.nextNode(); el; el = walker.nextNode()) {
        yield el;
        const shadow = el.shadowRoot || (el.localName.includes("-") ? chrome.dom?.openOrClosedShadowRoot?.(el) : null);
        if (shadow) yield* elements(shadow);
      }
    }
    for (const el of elements(doc.documentElement)) { // from <html>: some widgets live outside <body>
      const position = getComputedStyle(el).position;
      if (position === "sticky") {
        pinned.set(el, S.save(el, ["position"])); // the same flow space: nothing else moves
        el.style.setProperty("position", "static", "important");
        continue;
      }
      if (position !== "fixed") continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= vh || r.width * r.height > innerWidth * vh * 0.7) continue;
      const top = r.height > vh * 0.5 || r.top + r.bottom < vh;
      // A top bar stays hidden to the end, even if the page moves it lower later.
      if (!arg.first && (top || gone.has(el))) { want.add(el); gone.add(el); }
      else if (!top && !arg.last) want.add(el);
    }
    for (const [el, saved] of hidden) if (!want.has(el)) { S.put(el, saved); hidden.delete(el); }
    if (pinned.size > pinnedBefore) await frames();
    for (const el of want) {
      if (hidden.has(el)) continue;
      // Opacity as well: children whose own CSS says "visibility: visible" would still show.
      hidden.set(el, S.save(el, ["visibility", "opacity", "transition"]));
      el.style.setProperty("transition", "none", "important");
      el.style.setProperty("visibility", "hidden", "important");
      el.style.setProperty("opacity", "0", "important");
    }

    // Lazy images now on screen: wait for them a little (at most 1.5 s).
    const loading = [...doc.images].filter(img => {
      if (img.complete) return false;
      const r = img.getBoundingClientRect();
      return r.bottom > crop.y && r.top < crop.y + crop.h && r.width > 0;
    });
    if (loading.length) {
      await Promise.race([sleep(1500), Promise.all(loading.map(img => new Promise(r => {
        img.addEventListener("load", r, {once:true}); img.addEventListener("error", r, {once:true});
      })))]);
    }
    await frames();
    return {top:box ? box.scrollTop : scrollY};
  }
})();
