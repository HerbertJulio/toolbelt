// SiteNotes rules shared by the service worker, the page script and the popup: where a note belongs,
// its storage keys and its limits. Plain functions only (no DOM), so the service worker can load it too.
globalThis.SiteNotesShared = (() => {
  "use strict";
  const COLORS = ["yellow", "green", "blue", "pink"];
  const MAX_TEXT = 5000, MAX_NOTES = 500, MAX_PATH = 1000;
  const NOTE = "sitenotes/n/", HOST = "sitenotes/h/";

  // "https://www.GitHub.com:8443/a/b/?q#h" -> {scheme:"https", host:"github.com:8443", path:"/a/b"}; null when not a website.
  // The site is the host name without "www." (plus a port other than the default); the page is the path without query or hash.
  function where(address) {
    let u;
    try { u = new URL(String(address)); } catch { return null; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    let host = u.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\.(?=[^.]+\.)/, "");
    if (!host || host.length > 253) return null;
    if (u.port) host += ":" + u.port;
    const path = (u.pathname.replace(/\/+$/, "") || "/").slice(0, MAX_PATH);
    return {scheme:u.protocol.slice(0, -1), host, path};
  }
  // Note id: "site:github.com" or "page:github.com/a/b".
  const noteKey = (scope, at) => scope === "page" ? "page:" + at.host + at.path : "site:" + at.host;
  const noteStore = key => NOTE + key;     // one storage key per note
  const hostStore = host => HOST + host;   // per site: how many notes it has, where the note sits, minimized or not
  // Plain text with "\n" line breaks; control characters other than tab and line break are dropped.
  const cleanText = text => String(text ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  // Search ignores case and accents: "Cafe" finds "Café".
  const fold = text => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const urlOf = note => note.scheme + "://" + note.host + (note.scope === "page" ? note.path : "/");

  return Object.freeze({COLORS, MAX_TEXT, MAX_NOTES, MAX_PATH, NOTE, HOST, where, noteKey, noteStore, hostStore, cleanText, fold, urlOf});
})();
