"use strict";
// Toolbelt problem log. Errors from the service worker, the app pages and the local bridge are kept on this
// computer (chrome.storage.local, key "hub/log", the newest 300) so a report can be saved and sent by the user.
// Nothing is sent anywhere by this file. Addresses keep only their site and path, and Windows user names are
// replaced, because queries, fragments and folder names can carry personal data.
//
// Loaded first in the service worker (importScripts) and in every extension page (<script src="/core/log.js">).
// HubLog.add({app, msg, level, where}) records one entry. Pages hand their entries to the service worker,
// the only writer, so two pages never overwrite each other's entries.
(() => {
  const KEY = "hub/log", MAX = 300;
  const worker = typeof window === "undefined";

  function scrub(value) {
    return String(value ?? "")
      .replace(/\b(?:https?|chrome-extension|file|blob):\/\/[^\s"'<>)\]]+/gi, raw => {
        try {
          const u = new URL(raw);
          if (u.protocol === "chrome-extension:") return u.pathname;
          if (u.protocol === "file:") return "file://" + u.pathname.replace(/^\/[A-Za-z]:\/Users\/[^/]+/i, "/<user>");
          return u.origin + u.pathname;
        } catch { return raw.split(/[?#]/)[0]; }
      })
      .replace(/\b([A-Za-z]):[\\/]+Users[\\/]+[^\\/\s"']+/g, "$1:\\Users\\<user>")
      .slice(0, 1500);
  }
  // The app is the folder of the file that failed: /apps/<id>/...; anything else belongs to the core.
  function appOf(text) {
    const m = /\/apps\/([a-z0-9-]+)\//.exec(String(text || ""));
    return m ? m[1] : "core";
  }
  function entry(input) {
    const e = input || {};
    const where = scrub(e.where || (worker ? "service worker" : location.pathname));
    // The stack names the file that failed; without one, the page it happened on.
    const stack = String(e.stack || "").split("\n").filter(line => !line.includes("/core/log.js")).join("\n");
    const fromStack = appOf(stack);
    return {t: Number(e.t) || Date.now(), app: String(e.app || (fromStack !== "core" ? fromStack : appOf(where))).slice(0, 30),
      level: ["error", "warning", "shown"].includes(e.level) ? e.level : "error",
      msg: scrub(e.msg) || "(no message)", where, stack: scrub(stack.replace(/^Error\n/, "")).slice(0, 900), n: 1};
  }

  // ---------- Writer (service worker) ----------
  let queue = Promise.resolve();
  function write(items) {
    queue = queue.catch(() => {}).then(async () => {
      const saved = (await chrome.storage.local.get(KEY))[KEY];
      const list = Array.isArray(saved) ? saved : [];
      for (const item of items) {
        const last = list[list.length - 1];
        // The same message again within a minute counts up instead of filling the log.
        if (last && last.msg === item.msg && last.app === item.app && item.t - last.t < 60000) { last.n = (last.n || 1) + 1; last.t = item.t; }
        else list.push(item);
      }
      await chrome.storage.local.set({[KEY]: list.slice(-MAX)});
    });
    return queue;
  }
  function add(input) {
    const item = entry(input);
    if (worker) return write([item]);
    // A page: the service worker writes. If it does not answer (being restarted), write directly.
    return chrome.runtime.sendMessage({op: "hub.log", entry: item}).then(r => { if (!r?.ok) throw Error(); }).catch(() => write([item]));
  }
  async function read() {
    await queue.catch(() => {});
    const saved = (await chrome.storage.local.get(KEY))[KEY];
    return Array.isArray(saved) ? saved : [];
  }
  const clear = () => { queue = queue.catch(() => {}).then(() => chrome.storage.local.remove(KEY)); return queue; };

  // ---------- Automatic capture ----------
  const describe = reason => reason instanceof Error ? {msg: reason.message || String(reason), stack: reason.stack || ""} : {msg: String(reason)};
  const scope = globalThis;
  scope.addEventListener?.("error", e => {
    if (!e.error && !e.message) return; // a resource that did not load (an image), not a script error
    void add({...describe(e.error || e.message), stack: e.error?.stack || (e.filename ? e.filename + ":" + e.lineno : "")});
  });
  scope.addEventListener?.("unhandledrejection", e => { void add(describe(e.reason)); });
  // console.error is how the core and the apps report failures they recover from.
  const original = console.error.bind(console);
  console.error = (...args) => {
    original(...args);
    const parts = args.map(a => a instanceof Error ? a.message : typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })());
    const err = args.find(a => a instanceof Error);
    void add({msg: parts.join(" "), stack: err?.stack || new Error().stack || ""}).catch(() => {});
  };
  // Pages: every message shown to the user in red (class "bad") is recorded as "shown", so the report says what
  // the user saw. The text is recorded as shown on screen, in the interface language.
  if (!worker && typeof MutationObserver === "function") {
    const seen = new WeakMap();
    const check = el => {
      if (!(el instanceof Element) || !el.classList.contains("bad")) return;
      const text = el.textContent.trim().replace(/\s+/g, " ");
      if (!text || seen.get(el) === text) return;
      seen.set(el, text);
      void add({level: "shown", msg: text, app: appOf(location.pathname)});
    };
    const start = () => {
      const root = document.documentElement;
      new MutationObserver(list => {
        for (const m of list) {
          const target = m.target.nodeType === 1 ? m.target : m.target.parentElement;
          if (target) for (let el = target; el && el !== root; el = el.parentElement) check(el);
          for (const n of m.addedNodes || []) if (n.nodeType === 1) { check(n); n.querySelectorAll?.(".bad").forEach(check); }
        }
      }).observe(root, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"]});
    };
    if (document.documentElement) start(); else addEventListener("DOMContentLoaded", start, {once: true});
  }

  globalThis.HubLog = Object.freeze({add, read, clear, write, scrub, entry});
})();
