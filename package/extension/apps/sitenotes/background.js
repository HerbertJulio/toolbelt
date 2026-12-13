// SiteNotes service worker code: saves and deletes notes (every write goes through here, in order),
// the "Add note to this site" right-click item, and export / import. Notes never leave this computer.
(() => {
  "use strict";
  const APP = "sitenotes", MENU = "sitenotes-add", INDEX = "sitenotes/index";
  importScripts("/apps/sitenotes/shared.js");
  const S = SiteNotesShared, local = chrome.storage.local;
  const PAGES = chrome.runtime.getURL("apps/" + APP + "/");
  const quiet = () => void chrome.runtime.lastError;
  const private_ = () => chrome.extension?.inIncognitoContext === true; // the private-window copy of the worker (split mode)

  // ---------- Storage ----------
  // "sitenotes/index" {noteKey: {h: host, u: updated}} lists every note; "sitenotes/n/<noteKey>" holds one note;
  // "sitenotes/h/<host>" {count, place, min} tells the page script whether the site has notes and where to show them.
  let index = null, queue = Promise.resolve();
  async function loadIndex() {
    if (!index) {
      const v = (await local.get(INDEX))[INDEX];
      index = v && typeof v === "object" && !Array.isArray(v) ? v : {};
    }
    return index;
  }
  // fn(tx) reads with tx.get, saves with tx.put and deletes with tx.drop; writes run one at a time, only what changed is written.
  function change(fn) {
    const run = queue.then(async () => {
      const idx = await loadIndex(), puts = new Map(), drops = new Set(), hosts = new Set();
      const tx = {
        index:idx,
        async get(key) {
          if (puts.has(key)) return puts.get(key);
          if (drops.has(key) || !idx[key]) return null;
          return (await local.get(S.noteStore(key)))[S.noteStore(key)] || null;
        },
        put(n) { puts.set(n.key, n); drops.delete(n.key); idx[n.key] = {h:n.host, u:n.updated}; hosts.add(n.host); },
        drop(key) { if (!idx[key]) return; hosts.add(idx[key].h); puts.delete(key); drops.add(key); delete idx[key]; }
      };
      try {
        const out = await fn(tx);
        if (!puts.size && !drops.size) return out;
        const set = {[INDEX]:idx}, remove = [...drops].map(S.noteStore);
        for (const [k, n] of puts) set[S.noteStore(k)] = n;
        const metas = await local.get([...hosts].map(S.hostStore));
        for (const h of hosts) {
          const count = Object.values(idx).filter(e => e.h === h).length, old = metas[S.hostStore(h)];
          if (!count) { if (old) remove.push(S.hostStore(h)); }
          else if (old?.count !== count) set[S.hostStore(h)] = {count, place:old?.place || null, min:old?.min === true};
        }
        await local.set(set);
        if (remove.length) await local.remove(remove);
        return out;
      } catch (e) { index = null; throw e; } // read the index again next time
    });
    queue = run.catch(() => {});
    return run;
  }

  // ---------- Notes ----------
  const tooMany = () => Error(`SiteNotes keeps up to ${S.MAX_NOTES} notes. Delete some to add more.`);
  function checkText(text) {
    if (typeof text !== "string") throw Error("Something went wrong.");
    const body = S.cleanText(text);
    if (body.length > S.MAX_TEXT) throw Error("A note holds up to 5,000 characters.");
    return body;
  }
  // Creates, changes or (when the text is empty) deletes the note of a site or page. Returns the note, or null.
  function save(m) {
    const at = S.where(m.url);
    if (!at) return Promise.reject(Error("Notes work only on websites."));
    const scope = m.scope === "page" ? "page" : "site", key = S.noteKey(scope, at), body = checkText(m.text);
    return change(async tx => {
      const old = await tx.get(key);
      if (!body.trim()) { if (old) tx.drop(key); return null; }
      if (!old && Object.keys(tx.index).length >= S.MAX_NOTES) throw tooMany();
      const color = S.COLORS.includes(m.color) ? m.color : old?.color || "yellow";
      if (old && old.text === body && old.color === color) return old;
      const now = Date.now();
      const note = {key, scope, host:at.host, path:scope === "page" ? at.path : "", scheme:at.scheme, text:body, color,
        created:old?.created || now, updated:now};
      tx.put(note);
      return note;
    });
  }
  const cleanKey = k => typeof k === "string" && k.length < 1400 && /^(site|page):/.test(k) ? k : "";
  function remove(key) {
    if (!cleanKey(key)) return Promise.reject(Error("Unknown note."));
    return change(tx => { tx.drop(key); return null; });
  }
  async function list() {
    await queue;
    const keys = Object.keys(await loadIndex());
    if (!keys.length) return [];
    const v = await local.get(keys.map(S.noteStore));
    return keys.map(k => v[S.noteStore(k)]).filter(n => n && typeof n.text === "string").sort((a, b) => b.updated - a.updated);
  }
  // Where the note sits on the page and whether it is minimized, per site; kept only while the site has notes.
  function cleanPlace(p) {
    if (!p || typeof p !== "object") return null;
    const n = v => Number.isFinite(v) ? Math.round(Math.min(Math.max(v, 0), 20000)) : 0;
    return {h:p.h === "right" ? "right" : "left", x:n(p.x), v:p.v === "top" ? "top" : "bottom", y:n(p.y)};
  }
  function place(m) {
    const at = S.where(m.url);
    if (!at) return Promise.reject(Error("Notes work only on websites."));
    return change(async () => {
      const k = S.hostStore(at.host), old = (await local.get(k))[k];
      if (!old) return false;
      await local.set({[k]:{count:old.count, place:m.place === undefined ? old.place : cleanPlace(m.place), min:m.min === true}});
      return true;
    });
  }

  // ---------- Export and import ----------
  const FIELDS = ["scope", "host", "path", "scheme", "text", "color", "created", "updated"];
  async function exportAll() {
    const notes = (await list()).map(n => Object.fromEntries(FIELDS.map(f => [f, n[f]])));
    return {app:"SiteNotes", format:1, exportedAt:new Date().toISOString(), notes};
  }
  const isObject = v => !!v && typeof v === "object" && !Array.isArray(v);
  // A note from a file: exactly the exported fields, each one valid, and an address that reads back the same way.
  function fromFile(n) {
    if (!isObject(n) || Object.keys(n).length !== FIELDS.length || !FIELDS.every(f => Object.hasOwn(n, f))) return null;
    const {scope, host, path, scheme, text, color, created, updated} = n;
    if ((scope !== "site" && scope !== "page") || (scheme !== "http" && scheme !== "https") || !S.COLORS.includes(color)) return null;
    if (typeof host !== "string" || typeof path !== "string" || typeof text !== "string" || host.length > 260 || path.length > S.MAX_PATH) return null;
    if (!/^[a-z0-9.\-[\]:]+$/.test(host) || (scope === "site" ? path !== "" : !path.startsWith("/"))) return null;
    const at = S.where(scheme + "://" + host + (scope === "page" ? path : "/"));
    if (!at || at.host !== host || (scope === "page" && at.path !== path)) return null;
    const body = S.cleanText(text);
    if (!body.trim() || body.length > S.MAX_TEXT) return null;
    const time = t => Number.isFinite(t) && t >= Date.UTC(2000, 0, 1) && t <= Date.now() + 864e5;
    if (!time(created) || !time(updated)) return null;
    return {key:S.noteKey(scope, at), scope, host, path:scope === "page" ? path : "", scheme, text:body, color, created, updated};
  }
  async function importText(text) {
    if (typeof text !== "string" || text.length > 8e6) throw Error("This file is too big to be a SiteNotes export.");
    let data;
    try { data = JSON.parse(text); } catch { throw Error("This file is not a SiteNotes export."); }
    const known = ["app", "format", "exportedAt", "notes"];
    if (!isObject(data) || data.app !== "SiteNotes" || !Array.isArray(data.notes) || Object.keys(data).some(k => !known.includes(k))
      || (data.exportedAt !== undefined && typeof data.exportedAt !== "string")) throw Error("This file is not a SiteNotes export.");
    if (data.format !== 1) throw Error("This file comes from a newer SiteNotes. Update Toolbelt and try again.");
    if (!data.notes.length) throw Error("This file has no notes.");
    if (data.notes.length > S.MAX_NOTES) throw tooMany();
    const incoming = new Map();
    for (let i = 0; i < data.notes.length; i++) {
      const n = fromFile(data.notes[i]);
      if (!n) throw Error(`Note ${i + 1} in this file is not valid. Nothing was imported.`);
      if (!incoming.has(n.key) || incoming.get(n.key).updated < n.updated) incoming.set(n.key, n);
    }
    return change(async tx => {
      const fresh = [...incoming.keys()].filter(k => !tx.index[k]).length;
      if (Object.keys(tx.index).length + fresh > S.MAX_NOTES) throw Error(`Importing would go over ${S.MAX_NOTES} notes. Delete some notes first.`);
      let added = 0, updated = 0;
      for (const n of incoming.values()) {
        const old = await tx.get(n.key);
        if (old && old.updated >= n.updated) continue;
        tx.put(n);
        if (old) updated++; else added++;
      }
      return {added, updated, total:incoming.size};
    });
  }

  // ---------- Right-click item ----------
  async function createMenu() {
    await HubI18n.ready; // the title is created in the stored interface language
    if (!Hub.isEnabled(APP) || private_()) return;
    chrome.contextMenus.create({id:MENU, title:HubI18n.t("Add note to this site"), contexts:["page", "frame", "selection"],
      documentUrlPatterns:["http://*/*", "https://*/*"]}, quiet);
  }
  // The item outlives the service worker: give it the current language at startup and whenever it changes.
  const retitle = () => chrome.contextMenus.update(MENU, {title:HubI18n.t("Add note to this site")}, quiet);
  void HubI18n.ready.then(retitle);
  HubI18n.onChange(retitle);

  // Video call sites never get page scripts (core/apps.js); only host patterns appear there.
  function callSite(url) {
    let h = "";
    try { h = new URL(url).hostname; } catch { return true; }
    return (Hub.app(APP)?.content?.[0]?.excludeMatches || []).some(p => {
      const m = /^\*:\/\/(\*\.)?([^/]+)\//.exec(p);
      return m && (h === m[2] || (!!m[1] && h.endsWith("." + m[2])));
    });
  }
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== MENU) return;
    if (!Hub.isEnabled(APP) || private_() || !tab || tab.id == null || tab.id < 0 || tab.incognito) return;
    const url = tab.url || info.pageUrl || "";
    if (!S.where(url) || callSite(url)) return;
    const message = {op:APP + ".open", append:S.cleanText(info.selectionText || "").slice(0, S.MAX_TEXT)};
    // A tab that has not run the page script yet (it was open before the app was turned on) gets it now.
    chrome.tabs.sendMessage(tab.id, message, {frameId:0}).catch(async () => {
      await chrome.scripting.executeScript({target:{tabId:tab.id}, files:Hub.app(APP).content[0].js});
      await chrome.tabs.sendMessage(tab.id, message, {frameId:0});
    }).catch(() => {});
  });

  Hub.register(APP, {
    enable: () => createMenu(),
    disable: () => chrome.contextMenus.remove(MENU, quiet)
  });

  // ---------- Messages ----------
  const PAGE_OPS = ["save", "place"], POPUP_OPS = ["save", "remove", "list", "export", "import"];
  chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".") || m.op === APP + ".open") return;
    const op = m.op.slice(APP.length + 1), ours = s.id === chrome.runtime.id;
    const popup = ours && String(s.url || "").startsWith(PAGES);
    // The page script may only write notes of its own site, from the top frame of a normal (not private) tab.
    const page = ours && !popup && !!s.tab && s.frameId === 0 && !s.tab.incognito && !!S.where(s.url)
      && S.where(m.url)?.host === S.where(s.url).host;
    if (!(popup ? POPUP_OPS : page ? PAGE_OPS : []).includes(op) || private_()) { respond({ok:false, error:"Request refused."}); return; }
    (async () => {
      await Hub.ready;
      if (!Hub.isEnabled(APP)) throw Error("SiteNotes is turned off.");
      if (op === "save") return save(m);
      if (op === "place") return place(m);
      if (op === "remove") return remove(m.key);
      if (op === "list") return list();
      if (op === "export") return exportAll();
      if (op === "import") return importText(m.text);
    })().then(data => respond({ok:true, data:data ?? null}), e => respond({ok:false, error:e?.message || "Something went wrong."}));
    return true;
  });
})();
