// CleanLink page script: "Clean links when I copy them" (off by default). When the text being copied is
// exactly one web address, the clipboard gets the clean address instead. Any other text is left alone, and the
// page itself (including the field the text came from) is never changed: only what goes to the clipboard.
(() => {
  "use strict";
  const APP = "cleanlink", SETTINGS = "cleanlink/settings";
  if (window.top !== window) return;
  try { globalThis.__cleanlink?.teardown(); } catch {} // a previous copy of this script, after an update

  let listening = false;

  // The text this copy would put on the clipboard.
  function copiedText(e) {
    // A site's own copy handler already chose the text (for example a "Copy link" button).
    if (e.defaultPrevented) return e.clipboardData.getData("text/plain");
    const field = e.composedPath?.()[0] || e.target;
    if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
      if (field.type === "password") return "";
      try {
        const start = field.selectionStart, end = field.selectionEnd;
        return start == null || end == null ? "" : field.value.slice(start, end);
      } catch { return ""; }
    }
    return String(document.getSelection() || "");
  }

  function onCopy(e) {
    if (!e.isTrusted || !e.clipboardData) return;
    const text = copiedText(e);
    const m = /^(\s*)(\S+)(\s*)$/.exec(text || "");
    if (!m || !CleanLink.isUrl(m[2])) return;
    const r = CleanLink.clean(m[2]);
    if (!r.changed) return;
    e.preventDefault();
    e.clipboardData.clearData();
    e.clipboardData.setData("text/plain", m[1] + r.url + m[3]);
    const detail = CleanLink.summary(r).map(([t, v]) => HubI18n.t(t, v)).join(" · ");
    CleanLinkToast(HubI18n.t("Clean link copied"), detail);
    chrome.runtime.sendMessage({op: "cleanlink.count", params: r.removed.length}).catch(() => {});
  }

  function listen(on) {
    if (on === listening) return;
    listening = on;
    if (on) window.addEventListener("copy", onCopy);
    else window.removeEventListener("copy", onCopy);
  }
  function onStorage(changes, area) {
    if (area === "local" && changes[SETTINGS]) listen(changes[SETTINGS].newValue?.cleanOnCopy === true);
  }
  function onMessage(m) { if (m?.op === "hub.disable" && m.app === APP) teardown(); }
  function teardown() {
    listen(false);
    for (const toast of document.querySelectorAll("[data-cleanlink-toast]")) toast.remove();
    chrome.storage.onChanged.removeListener(onStorage);
    chrome.runtime.onMessage.removeListener(onMessage);
    delete globalThis.__cleanlink;
  }
  globalThis.__cleanlink = {teardown};
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.storage.onChanged.addListener(onStorage);
  chrome.storage.local.get(SETTINGS).then(v => listen(v[SETTINGS]?.cleanOnCopy === true)).catch(() => {});
})();
