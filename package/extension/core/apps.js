// Toolbelt app registry. Read by the service worker (importScripts) and by the pages (<script>).
// To add an app: create apps/<id>/ and add an entry here. See dev/README.md.
//
// Fields:
//   id                short name: lowercase letters, digits and hyphens; also the folder name
//   name, description, version, icon (path from the extension root)
//   enabledByDefault  true: the app starts enabled on a fresh install
//   popup             page opened when the app is tapped in the toolbar popup (optional)
//   panel             Chrome side panel page (optional)
//   background        service worker script of the app (optional); it gets the global Hub object
//   content           page scripts injected while the app is enabled (chrome.scripting.registerContentScripts format)
//   translations      script with the app's dictionaries, HubI18n.add("pt", {...}) (optional). Loaded by the service
//                     worker and the toolbar popup; app pages and page scripts load it themselves. See core/i18n.js.
//
// Messages: all apps share the same chrome.runtime.onMessage. Use "op" names prefixed with the app id;
// ops starting with "hub." belong to the core.
globalThis.HUB_APPS = Object.freeze([
  {
    id: "clipsaver",
    name: "ClipSaver",
    description: "Download videos from YouTube, Instagram, TikTok, Facebook, LinkedIn and thousands of other sites.",
    version: "6.1.0",
    icon: "apps/clipsaver/icon-128.png",
    enabledByDefault: true,
    popup: "apps/clipsaver/popup.html",
    panel: "apps/clipsaver/sidepanel.html",
    background: "apps/clipsaver/background.js",
    translations: "apps/clipsaver/translations.js",
    content: [{
      js: ["core/i18n.js", ...["translations.js", "sources.js", "rules.js", "platforms.js", "menu.js", "player.js"].map(f => "apps/clipsaver/" + f)],
      matches: ["http://*/*", "https://*/*"],
      excludeMatches: ["*://meet.google.com/*", "*://*.meet.google.com/*", "*://teams.microsoft.com/*", "*://teams.live.com/*",
        "*://teams.cloud.microsoft/*", "*://meet.jit.si/*"],
      allFrames: true,
      matchOriginAsFallback: true,
      runAt: "document_start"
    }]
  }
]);
