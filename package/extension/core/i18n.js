"use strict";
// Toolbelt interface language. Runs in the service worker, the extension pages and the page scripts.
//
// English text is the key: code and HTML stay in English, and each app ships a dictionary that maps
// English text to other languages (HubI18n.add). Pages call HubI18n.watch(root): text nodes and the
// title, placeholder, aria-label and alt attributes under root are translated, including text added later.
// Elements with translate="no" (and their children) are left alone: use it for video titles, file names,
// paths, URLs and any other text that comes from the user or from a site.
//
// Dictionary keys may hold placeholders: "{n} apps on" matches "3 apps on" and gives "3 apps ligados".
// A placeholder value is itself translated when it is a whole key ("Format: {mode}" + "MP3 audio").
//
// The choice lives in chrome.storage.local "hub/prefs".language: "auto" (browser language), "en" or "pt".
(() => {
  if (globalThis.HubI18n) return;
  const LANGUAGES = ["en", "pt"];
  const LOCALES = {en: "en-US", pt: "pt-BR"};
  const ATTRIBUTES = ["title", "placeholder", "aria-label", "alt"];
  const SKIP = "[translate=no],script,style,textarea,code,pre,kbd";
  const tables = {}, patterns = {};
  for (const code of LANGUAGES) { tables[code] = new Map(); patterns[code] = []; }
  let choice = "auto", lang = browserLanguage(), sorted = true;
  // Watched roots are held weakly: a page script's button that leaves the page can be garbage collected.
  const listeners = new Set(), roots = new Set(), watched = new WeakSet();

  function browserLanguage() {
    let ui = "";
    try { ui = chrome.i18n.getUILanguage(); } catch {}
    ui = String(ui || globalThis.navigator?.language || "en").toLowerCase();
    return ui.startsWith("pt") ? "pt" : "en";
  }
  const resolve = value => LANGUAGES.includes(value) ? value : browserLanguage();

  // ---------- Dictionaries ----------
  function compile(key, value) {
    const names = [];
    const source = key.split(/\{(\w+)\}/).map((part, i) => {
      if (i % 2) { names.push(part); return "([\\s\\S]+?)"; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("");
    return {re: new RegExp("^" + source + "$"), names, value, weight: key.replace(/\{\w+\}/g, "").length};
  }
  function add(code, dictionary) {
    if (!tables[code] || !dictionary) return;
    for (const [key, value] of Object.entries(dictionary)) {
      if (typeof value !== "string" || !key) continue;
      if (/\{\w+\}/.test(key)) { patterns[code].push(compile(key, value)); sorted = false; }
      else tables[code].set(key, value);
    }
    if (typeof document !== "undefined") refresh();
  }
  function lookup(text, depth = 0) {
    const table = tables[lang];
    const exact = table.get(text);
    if (exact != null) return exact;
    if (depth > 1) return null;
    if (!sorted) { for (const code of LANGUAGES) patterns[code].sort((a, b) => b.weight - a.weight); sorted = true; }
    for (const p of patterns[lang]) {
      const m = p.re.exec(text);
      if (!m) continue;
      const values = {};
      p.names.forEach((name, i) => { const v = m[i + 1]; values[name] = lookup(v, depth + 1) ?? v; });
      return p.value.replace(/\{(\w+)\}/g, (all, name) => name in values ? values[name] : all);
    }
    return null;
  }
  // Translates one piece of text, keeping its surrounding spaces.
  function translate(text) {
    if (lang === "en" || typeof text !== "string" || !text.trim()) return text;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    // HTML often wraps a sentence over several lines: match with the spaces collapsed too.
    const found = lookup(m[2]) ?? (/\s\s|[\n\t]/.test(m[2]) ? lookup(m[2].replace(/\s+/g, " ")) : null);
    return found == null ? text : m[1] + found + m[3];
  }
  // For code: t("Download {name}", {name}) translates the template first, then fills it in.
  function t(text, values) {
    let out = translate(String(text));
    if (values) out = out.replace(/\{(\w+)\}/g, (all, name) => name in values ? String(values[name]) : all);
    return out;
  }

  // ---------- Pages ----------
  const textState = new WeakMap(), attrState = new WeakMap();
  const skipped = node => {
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return node.parentNode?.nodeType !== 11; // text right under a shadow root is fine
    return !!el.closest(SKIP);
  };
  function translateText(node) {
    if (skipped(node)) return;
    const now = node.data, saved = textState.get(node);
    const source = saved && now === saved.shown ? saved.source : now;
    const shown = translate(source);
    textState.set(node, {source, shown});
    if (shown !== now) node.data = shown;
  }
  function translateAttribute(el, name) {
    if (!el.hasAttribute(name) || skipped(el)) return;
    let state = attrState.get(el);
    if (!state) attrState.set(el, state = {});
    const now = el.getAttribute(name), saved = state[name];
    const source = saved && now === saved.shown ? saved.source : now;
    const shown = translate(source);
    state[name] = {source, shown};
    if (shown !== now) el.setAttribute(name, shown);
  }
  function translateTree(root) {
    if (!root) return;
    if (root.nodeType === 3) { translateText(root); return; }
    if (root.nodeType === 1) for (const name of ATTRIBUTES) translateAttribute(root, name);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: n => n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 3) translateText(n);
      else for (const name of ATTRIBUTES) translateAttribute(n, name);
    }
  }
  // Translates root now and keeps translating what is added or changed under it.
  function watch(root = document) {
    if (typeof MutationObserver === "undefined" || !root || watched.has(root)) return;
    watched.add(root); roots.add(new WeakRef(root));
    translateTree(root.nodeType === 9 ? root.documentElement : root);
    new MutationObserver(records => {
      for (const r of records) {
        if (r.type === "characterData") translateText(r.target);
        else if (r.type === "attributes") translateAttribute(r.target, r.attributeName);
        else for (const n of r.addedNodes) translateTree(n);
      }
    }).observe(root, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:ATTRIBUTES});
  }
  function refresh() {
    if (typeof document === "undefined") return;
    if (document.documentElement && watched.has(document)) document.documentElement.lang = lang;
    for (const ref of roots) {
      const root = ref.deref();
      if (!root) { roots.delete(ref); continue; }
      translateTree(root.nodeType === 9 ? root.documentElement : root);
    }
  }

  // ---------- Choice ----------
  function apply(value) {
    choice = ["auto", ...LANGUAGES].includes(value) ? value : "auto";
    const next = resolve(choice);
    if (next === lang) return;
    lang = next;
    refresh();
    for (const fn of listeners) { try { fn(lang); } catch (e) { console.error(e); } }
  }
  let ready = Promise.resolve();
  try {
    ready = chrome.storage.local.get("hub/prefs").then(v => apply(v["hub/prefs"]?.language)).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes["hub/prefs"]) apply(changes["hub/prefs"].newValue?.language);
    });
  } catch {}

  globalThis.HubI18n = Object.freeze({
    add, t, watch, ready,
    get language() { return lang; },     // "en" or "pt": the language in use
    get choice() { return choice; },     // "auto", "en" or "pt": what the user picked
    locale: () => LOCALES[lang],         // for toLocaleString / Intl
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    languages: LANGUAGES
  });
})();
