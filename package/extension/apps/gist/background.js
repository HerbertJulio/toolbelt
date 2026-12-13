// Gist service worker code: the reading memory. Pages are analyzed and stored here, in IndexedDB (database
// "gist", in the extension's own storage), with an inverted index for search. Nothing leaves the computer:
// this app makes no network requests at all.
(() => {
  "use strict";
  const APP = "gist";
  const PAGES = chrome.runtime.getURL("apps/gist/");
  try { importScripts("/apps/gist/text.js", "/apps/gist/privacy.js"); } catch (e) { console.error("Gist: helpers failed to load.", e); }

  const SETTINGS = "gist/settings", DEV = "gist/dev";
  const MAX_PAGES = 5000, DAY = 86400000;
  const clean = (v = {}) => ({memory:v.memory === true, pausedUntil:Number(v.pausedUntil) > Date.now() ? Number(v.pausedUntil) : 0,
    ignored:[...new Set((Array.isArray(v.ignored) ? v.ignored : []).map(s => GistPrivacy.siteOf(s)).filter(Boolean))].slice(0, 500)});
  let settings = clean(), fast = false;
  const loaded = chrome.storage.local.get([SETTINGS, DEV]).then(v => { settings = clean(v[SETTINGS]); fast = v[DEV]?.fastRead === true; });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local") return;
    if (c[SETTINGS]) settings = clean(c[SETTINGS].newValue);
    if (c[DEV]) fast = c[DEV].newValue?.fastRead === true; // automated tests only: read thresholds of 2 s and 4 s
  });
  const saveSettings = async patch => { await loaded; settings = clean({...settings, ...patch}); await chrome.storage.local.set({[SETTINGS]:settings}); return settings; };

  // Why this page is not remembered ("" means it will be, once read).
  async function reason(url, incognito) {
    await loaded;
    if (incognito) return "incognito";
    const rule = GistPrivacy.check(url);
    if (rule) return rule;
    if (GistPrivacy.ignored(url, settings.ignored)) return "ignored";
    if (!settings.memory) return "off";
    if (settings.pausedUntil > Date.now()) return "paused";
    return "";
  }

  // ---------- IndexedDB ----------
  let opening = null;
  function db() {
    if (!opening) opening = new Promise((resolve, reject) => {
      const r = indexedDB.open("gist", 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        const pages = d.createObjectStore("pages", {keyPath:"id", autoIncrement:true});
        pages.createIndex("key", "key", {unique:true});
        pages.createIndex("last", "last");
        pages.createIndex("host", "host");
        d.createObjectStore("terms", {keyPath:"t"});   // inverted index: {t: term, d: {pageId: weight}}
        d.createObjectStore("meta", {keyPath:"k"});    // {k:"stats", n, total, bytes, lens: {pageId: length}}
      };
      r.onsuccess = () => {
        const d = r.result;
        d.onversionchange = () => { d.close(); opening = null; };
        d.onclose = () => { opening = null; };
        resolve(d);
      };
      r.onerror = () => { opening = null; reject(r.error || Error("Could not open the memory.")); };
    });
    return opening;
  }
  const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const finished = tx => new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error || Error("The memory could not be saved."));
  });
  const emptyStats = () => ({k:"stats", n:0, total:0, bytes:0, lens:{}});
  const sizeOf = page => JSON.stringify(page).length + Object.keys(page.index || {}).reduce((n, t) => n + t.length + 12, 0);

  async function post(terms, id, index, add) {
    const keys = Object.keys(index || {});
    const recs = await Promise.all(keys.map(t => req(terms.get(t))));
    keys.forEach((t, i) => {
      const rec = recs[i] || {t, d:{}};
      if (add) rec.d[id] = index[t]; else delete rec.d[id];
      let any = false;
      for (const k in rec.d) { any = true; break; }
      if (any) terms.put(rec); else if (recs[i]) terms.delete(t);
    });
  }
  async function drop(stores, stats, page) {
    await post(stores.terms, page.id, page.index, false);
    stores.pages.delete(page.id);
    stats.n = Math.max(0, stats.n - 1);
    stats.total = Math.max(0, stats.total - (page.dl || 0));
    stats.bytes = Math.max(0, stats.bytes - sizeOf(page));
    delete stats.lens[page.id];
  }
  function openStores(d, mode) {
    const tx = d.transaction(["pages", "terms", "meta"], mode);
    return {tx, pages:tx.objectStore("pages"), terms:tx.objectStore("terms"), meta:tx.objectStore("meta")};
  }

  async function store(record) {
    const d = await db();
    const s = openStores(d, "readwrite"), done = finished(s.tx);
    const [old, saved] = await Promise.all([req(s.pages.index("key").get(record.key)), req(s.meta.get("stats"))]);
    const stats = saved || emptyStats();
    if (old) {
      record.id = old.id; record.first = old.first; record.visits = (old.visits || 1) + 1;
      await drop(s, stats, old);
    } else { record.first = record.last; record.visits = 1; }
    const id = await req(s.pages.put(record));
    record.id = id;
    await post(s.terms, id, record.index, true);
    stats.n++; stats.total += record.dl; stats.bytes += sizeOf(record); stats.lens[id] = record.dl;
    // Oldest pages go first once the memory is full.
    while (stats.n > MAX_PAGES) {
      const cursor = await req(s.pages.index("last").openCursor());
      if (!cursor || cursor.value.id === id) break;
      await drop(s, stats, cursor.value);
    }
    s.meta.put(stats);
    await done;
    return {id, visits:record.visits};
  }

  // Analysis of a page the user read: summary, key terms and the weighted terms for search.
  async function remember(page, sender) {
    const where = String(sender.url || sender.tab?.url || "");
    const why = await reason(where, sender.tab?.incognito === true);
    if (why) return {saved:false, reason:why};
    let address = where;
    try {
      const c = new URL(String(page.canonical || "")), w = new URL(where);
      if (/^https?:$/.test(c.protocol) && c.hostname.replace(/^www\./, "") === w.hostname.replace(/^www\./, "") && !GistPrivacy.check(c.href)) address = c.href;
    } catch {}
    const {url, key, host} = GistPrivacy.clean(address);
    const blocks = (Array.isArray(page.blocks) ? page.blocks : []).slice(0, 600)
      .map(b => ({type:["p", "li", "quote", "h"].includes(b?.type) ? b.type : "p", text:String(b?.text || "").slice(0, 5000)})).filter(b => b.text);
    const title = String(page.title || "").slice(0, 300) || host;
    const a = GistText.analyze({title, blocks, hint:String(page.lang || "")});
    const outline = (Array.isArray(page.outline) ? page.outline : []).map(t => String(t).slice(0, 200)).filter(Boolean).slice(0, 30);
    const description = String(page.description || "").slice(0, 400);
    const summary = a.summary.length ? a.summary : description ? [description] : [];
    const {index, dl} = GistText.pageIndex({title, keyTerms:a.keyTerms, outline, summary, bodyTerms:a.bodyTerms, lang:a.lang});
    if (!dl) return {saved:false, reason:"empty"};
    const kinds = ["article", "product", "recipe", "video", "docs", "forum", "page"];
    const record = {key, url, host, title, lang:a.lang, kind:kinds.includes(page.kind) ? page.kind : "page", summary, terms:a.keyTerms,
      outline, description, words:a.words, minutes:a.minutes, last:Date.now(), index, dl};
    const r = await store(record);
    return {saved:true, ...r};
  }

  // ---------- Search ----------
  async function search({q = "", days = 0, host = "", limit = 30}) {
    const d = await db();
    const s = openStores(d, "readonly");
    const since = Number(days) > 0 ? Date.now() - Number(days) * DAY : 0;
    const wanted = p => p && p.last >= since && (!host || p.host === host);
    const groups = GistText.parseQuery(q);
    const pages = [];
    if (!groups.length) {
      await new Promise((resolve, reject) => {
        const r = s.pages.index("last").openCursor(null, "prev");
        r.onsuccess = () => {
          const c = r.result;
          if (!c || pages.length >= limit) { resolve(); return; }
          if (wanted(c.value)) pages.push(c.value);
          c.continue();
        };
        r.onerror = () => reject(r.error);
      });
    } else {
      const stats = (await req(s.meta.get("stats"))) || emptyStats();
      const lookups = await Promise.all(groups.map(async g => {
        const exact = [...g.terms];
        const got = await Promise.all(exact.map(([t]) => req(s.terms.get(t))));
        const list = got.map((rec, i) => rec && {d:rec.d, w:exact[i][1]}).filter(Boolean);
        if (g.prefix) {
          const more = await req(s.terms.getAll(IDBKeyRange.bound(g.prefix, g.prefix + "￿"), 60));
          for (const rec of more) if (!g.terms.has(rec.t)) list.push({d:rec.d, w:0.6});
        }
        return list;
      }));
      const ranked = GistText.rank(groups, lookups, {n:stats.n, avgdl:stats.total / Math.max(1, stats.n), lens:stats.lens});
      for (const r of ranked.slice(0, 400)) {
        if (pages.length >= limit) break;
        const p = await req(s.pages.get(r.id));
        if (wanted(p)) pages.push(p);
      }
    }
    return pages.map(p => {
      const best = groups.length ? GistText.bestSentence([...p.summary, p.description], groups) : null;
      const snippet = best?.hits ? {text:best.text, ranges:best.ranges} : {text:p.summary[0] || p.description || "", ranges:[]};
      return {id:p.id, url:p.url, title:p.title, host:p.host, last:p.last, visits:p.visits, kind:p.kind, lang:p.lang, snippet,
        titleRanges:groups.length ? GistText.marks(p.title, groups).ranges : []};
    });
  }
  async function hosts() {
    const d = await db();
    const s = openStores(d, "readonly"), counts = new Map();
    await new Promise((resolve, reject) => {
      const r = s.pages.index("host").openKeyCursor();
      r.onsuccess = () => { const c = r.result; if (!c) { resolve(); return; } counts.set(c.key, (counts.get(c.key) || 0) + 1); c.continue(); };
      r.onerror = () => reject(r.error);
    });
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 60).map(([host, n]) => ({host, n}));
  }
  async function stats() {
    const d = await db();
    const st = (await req(openStores(d, "readonly").meta.get("stats"))) || emptyStats();
    return {pages:st.n, bytes:st.bytes, max:MAX_PAGES};
  }
  async function savedAt(url) {
    let key;
    try { key = GistPrivacy.clean(url).key; } catch { return null; }
    const d = await db();
    const p = await req(openStores(d, "readonly").pages.index("key").get(key));
    return p ? {id:p.id, last:p.last, visits:p.visits} : null;
  }
  async function remove(id) {
    const d = await db();
    const s = openStores(d, "readwrite"), done = finished(s.tx);
    const [page, saved] = await Promise.all([req(s.pages.get(Number(id))), req(s.meta.get("stats"))]);
    if (page) { const st = saved || emptyStats(); await drop(s, st, page); s.meta.put(st); }
    await done;
    return {};
  }
  async function clearAll() {
    const d = await db();
    const s = openStores(d, "readwrite"), done = finished(s.tx);
    s.pages.clear(); s.terms.clear(); s.meta.clear();
    await done;
    return {};
  }
  async function exportAll() {
    const d = await db();
    const all = await req(openStores(d, "readonly").pages.getAll());
    return JSON.stringify({app:"Gist", exported:new Date().toISOString(), pages:all.map(({index, dl, key, ...p}) => ({...p,
      first:new Date(p.first).toISOString(), last:new Date(p.last).toISOString()}))}, null, 1);
  }

  // ---------- Messages ----------
  const POPUP = {
    async state(m) {
      await loaded;
      const url = String(m.url || "");
      const why = url ? await reason(url, m.incognito === true) : "address";
      return {settings, stats:await stats(), hosts:await hosts(), page:{reason:why, saved:url && !GistPrivacy.check(url) ? await savedAt(url) : null}};
    },
    async settings(m) {
      await loaded;
      const patch = {};
      if (typeof m.memory === "boolean") patch.memory = m.memory;
      if (typeof m.pause === "number") patch.pausedUntil = m.pause > 0 ? Date.now() + Math.min(m.pause, 1440) * 60000 : 0;
      if (m.ignore) { const site = GistPrivacy.siteOf(m.ignore); if (!site) throw Error("Type a site address, like example.com."); patch.ignored = [...settings.ignored, site]; }
      if (m.unignore) patch.ignored = settings.ignored.filter(s => s !== m.unignore);
      return saveSettings(patch);
    },
    search:m => search({q:String(m.q || "").slice(0, 200), days:Number(m.days) || 0, host:String(m.host || ""), limit:Math.min(Number(m.limit) || 30, 100)}),
    delete:m => remove(m.id),
    clear:() => clearAll(),
    export:() => exportAll()
  };
  const PAGE = {
    async watch(m, s) {
      const why = await reason(String(s.url || s.tab?.url || ""), s.tab?.incognito === true);
      return why ? {remember:false} : {remember:true, seconds:fast ? {scrolled:2, any:4} : {scrolled:20, any:45}};
    },
    remember:(m, s) => remember(m.page || {}, s)
  };

  chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".")) return;
    if (s.id !== chrome.runtime.id) return;
    const name = m.op.slice(APP.length + 1);
    const fromPopup = String(s.url || "").startsWith(PAGES);
    const handler = fromPopup ? POPUP[name] : s.tab && s.frameId === 0 ? PAGE[name] : null;
    if (!handler || !Object.hasOwn(fromPopup ? POPUP : PAGE, name)) return;
    (async () => {
      await Hub.ready;
      if (!Hub.isEnabled(APP)) return respond({ok:false, error:"Gist is turned off."});
      respond({ok:true, data:await handler(m, s)});
    })().catch(e => respond({ok:false, error:e?.message || "Something went wrong."}));
    return true;
  });

  Hub.register(APP, {
    enable() {},
    disable() { void db().then(d => { d.close(); opening = null; }).catch(() => {}); }
  });
})();
