// PopOut service worker code: the keyboard shortcut and the right-click menu item that float the page's video.
// The work itself is in pip.js, shared with the popup. Nothing is stored and nothing leaves the computer.
(() => {
  "use strict";
  const APP = "popout", COMMAND = "float-video", MENU = "popout-float";
  importScripts("/apps/popout/pip.js");
  const quiet = () => void chrome.runtime.lastError;
  const title = () => HubI18n.t("Float video with PopOut");

  // ---------- Right-click menu ----------
  async function createMenu() {
    await HubI18n.ready; // the title is created in the stored interface language
    if (!Hub.isEnabled(APP)) return;
    chrome.contextMenus.create({id:MENU, title:title(), contexts:["video", "page", "frame"],
      documentUrlPatterns:["http://*/*", "https://*/*"]}, quiet);
  }
  // The item outlives the service worker: give it the current language at startup and whenever it changes
  // (when the app is off the item does not exist, and update only sets lastError).
  const retitle = () => chrome.contextMenus.update(MENU, {title:title()}, quiet);
  void HubI18n.ready.then(retitle);
  HubI18n.onChange(retitle);

  Hub.register(APP, {
    enable: () => createMenu(),
    disable: () => chrome.contextMenus.remove(MENU, quiet)
  });

  // ---------- Float or close ----------
  // Shows a failure on the page itself; pages Chrome keeps extensions out of get a notification instead.
  function tell(tabId, message) {
    const text = HubI18n.t(message);
    chrome.scripting.executeScript({target:{tabId, frameIds:[0]}, func:PopOut.toast, args:[text]}).catch(() => {
      chrome.notifications.create(APP + "/message", {type:"basic", iconUrl:Hub.url("apps/popout/icon-128.png"), title:"PopOut",
        message:text, priority:0}, quiet);
    });
  }
  // Must run synchronously inside the event: Chrome only lends the user gesture to calls made before any await.
  // Until the core has read its saved state, Hub.isEnabled gives the default (on); the first step only reads the
  // page, and the saved state is checked again before anything changes.
  function run(tab, preferFrame = null) {
    if (tab?.id == null || tab.id < 0 || !Hub.isEnabled(APP)) return;
    const allowed = () => Hub.ready.then(() => Hub.isEnabled(APP));
    void PopOut.toggle(tab.id, {preferFrame, allowed}).then(r => {
      if (!r.ok && r.error && Hub.isEnabled(APP)) tell(tab.id, r.error);
    });
  }

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command !== COMMAND) return;
    run(tab);
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== MENU) return;
    // Right-clicked on a video: that video's frame wins, even over a video playing elsewhere on the page.
    run(tab, info.mediaType === "video" ? info.frameId ?? 0 : null);
  });
})();
