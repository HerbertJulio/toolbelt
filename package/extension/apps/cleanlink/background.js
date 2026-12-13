// CleanLink service worker code: the right-click items that copy a clean link, and the counters.
// Links are cleaned on this computer by cleaner.js; nothing is fetched and nothing leaves the computer.
(() => {
  "use strict";
  const APP = "cleanlink", PAGES = chrome.runtime.getURL("apps/cleanlink/");
  const STATS = "cleanlink/stats", MENU_LINK = "cleanlink-link", MENU_PAGE = "cleanlink-page";
  importScripts("/apps/cleanlink/cleaner.js", "/apps/cleanlink/toast.js");
  const quiet = () => void chrome.runtime.lastError;
  const titles = () => ({[MENU_LINK]: HubI18n.t("Copy clean link with CleanLink"), [MENU_PAGE]: HubI18n.t("Copy clean page link with CleanLink")});

  // ---------- Right-click menu ----------
  async function createMenus() {
    await HubI18n.ready; // the titles are created in the stored interface language
    if (!Hub.isEnabled(APP)) return;
    const web = ["http://*/*", "https://*/*"], t = titles();
    chrome.contextMenus.create({id: MENU_LINK, title: t[MENU_LINK], contexts: ["link"], documentUrlPatterns: web, targetUrlPatterns: web}, quiet);
    chrome.contextMenus.create({id: MENU_PAGE, title: t[MENU_PAGE], contexts: ["page", "frame"], documentUrlPatterns: web}, quiet);
  }
  function removeMenus() { for (const id of [MENU_LINK, MENU_PAGE]) chrome.contextMenus.remove(id, quiet); }
  // The items outlive the service worker: give them the current language at startup and whenever it changes
  // (when the app is off they do not exist, and update only sets lastError).
  const retitle = () => { for (const [id, title] of Object.entries(titles())) chrome.contextMenus.update(id, {title}, quiet); };
  void HubI18n.ready.then(retitle);
  HubI18n.onChange(retitle);

  Hub.register(APP, {enable: () => createMenus(), disable: () => removeMenus()});

  // ---------- Counters ----------
  let saving = Promise.resolve();
  function count(params) {
    const n = Math.max(0, Math.min(100, Math.floor(Number(params) || 0)));
    saving = saving.then(async () => {
      const {[STATS]: s = {}} = await chrome.storage.local.get(STATS);
      await chrome.storage.local.set({[STATS]: {links: (s.links || 0) + 1, params: (s.params || 0) + n}});
    }).catch(() => {});
    return saving;
  }

  // ---------- Copy from the right-click menu ----------
  // The service worker has no clipboard: this function runs in the page (in the frame that was right-clicked)
  // and writes there. Self-contained, as chrome.scripting.executeScript requires.
  async function writeClipboard(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    // Pages without the async clipboard (plain http) or that block it: copy from a hidden text box,
    // then give the page back its focus and selection.
    const active = document.activeElement, selection = document.getSelection(), ranges = [];
    for (let i = 0; i < (selection?.rangeCount || 0); i++) ranges.push(selection.getRangeAt(i));
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.cssText = "all:initial;position:fixed;top:0;left:-9999px;opacity:0;white-space:pre";
    (document.body || document.documentElement).append(box);
    box.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    box.remove();
    if (selection) { selection.removeAllRanges(); for (const r of ranges) selection.addRange(r); }
    try { active?.focus?.({preventScroll: true}); } catch {}
    return ok;
  }
  async function copyIn(tabId, frameId, text) {
    try {
      const [res] = await chrome.scripting.executeScript({target: {tabId, frameIds: [frameId]}, func: writeClipboard, args: [text]});
      return res?.result === true;
    } catch { return false; }
  }
  async function copyFromMenu(tabId, frameId, r) {
    let ok = await copyIn(tabId, frameId, r.url);
    if (!ok && frameId) ok = await copyIn(tabId, 0, r.url);
    await Hub.ready;
    if (!Hub.isEnabled(APP)) return;
    if (!ok) {
      chrome.notifications.create(APP + "/failed", {type: "basic", iconUrl: Hub.url("apps/cleanlink/icon-128.png"), title: "CleanLink",
        message: HubI18n.t("Could not copy on this page. Open CleanLink from the Toolbelt button to copy the link."), priority: 0}, quiet);
      return;
    }
    if (r.changed) void count(r.removed.length);
    const detail = CleanLink.summary(r).map(([t, v]) => HubI18n.t(t, v)).join(" · ");
    chrome.scripting.executeScript({target: {tabId, frameIds: [0]}, func: CleanLinkToast,
      args: [HubI18n.t(r.changed ? "Clean link copied" : "Link copied"), detail]}).catch(() => {});
  }
  let hubReady = false;
  void Hub.ready.then(() => { hubReady = true; });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== MENU_LINK && info.menuItemId !== MENU_PAGE) return;
    if (tab?.id == null || tab.id < 0) return;
    // The items only exist while the app is on; once the core has read its saved state, check it here too.
    if (hubReady && !Hub.isEnabled(APP)) return;
    // On a frame, "this page" is still the address in the tab's address bar.
    const address = info.menuItemId === MENU_LINK ? info.linkUrl : info.pageUrl;
    if (!CleanLink.isUrl(address)) return;
    // No await before the copy is injected: Chrome lends the click's user gesture only to calls made right
    // away, and the fallback for plain http pages needs it.
    void copyFromMenu(tab.id, info.frameId || 0, CleanLink.clean(address));
  });

  // ---------- Messages ----------
  // cleanlink.count: a clean link was copied by the popup or by the page script (counts it once).
  chrome.runtime.onMessage.addListener((m, s, respond) => {
    if (m?.op !== "cleanlink.count") return;
    const fromPopup = String(s.url || "").startsWith(PAGES);
    if (s.id !== chrome.runtime.id || (!fromPopup && !s.tab)) return;
    (async () => {
      await Hub.ready;
      if (!Hub.isEnabled(APP)) return respond({ok: false, error: "The app is turned off."});
      await count(m.params);
      respond({ok: true, data: {}});
    })();
    return true;
  });
})();
