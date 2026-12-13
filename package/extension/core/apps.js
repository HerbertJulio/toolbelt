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
// Video call sites: no app touches their pages.
const CALL_SITES = ["*://meet.google.com/*", "*://*.meet.google.com/*", "*://teams.microsoft.com/*", "*://teams.live.com/*",
  "*://teams.cloud.microsoft/*", "*://meet.jit.si/*"];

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
      excludeMatches: CALL_SITES,
      allFrames: true,
      matchOriginAsFallback: true,
      runAt: "document_start"
    }]
  },
  {
    id: "pricetrail",
    name: "PriceTrail",
    description: "Price history and a fair-price verdict on product pages, with an alert when the price drops.",
    version: "1.1.0",
    icon: "apps/pricetrail/icon-128.png",
    enabledByDefault: true,
    popup: "apps/pricetrail/popup.html",
    background: "apps/pricetrail/background.js",
    translations: "apps/pricetrail/translations.js",
    content: [{
      js: ["core/i18n.js", "apps/pricetrail/translations.js", "apps/pricetrail/page.js"],
      matches: ["http://*/*", "https://*/*"],
      excludeMatches: CALL_SITES,
      runAt: "document_idle"
    }]
  },
  {
    id: "briefing",
    name: "Briefing",
    description: "News on the topics you choose, from the main news outlets, with a daily summary.",
    version: "1.0.0",
    icon: "apps/briefing/icon-128.png",
    enabledByDefault: true,
    popup: "apps/briefing/popup.html",
    background: "apps/briefing/background.js",
    translations: "apps/briefing/translations.js"
  },
  {
    id: "shopcheck",
    name: "ShopCheck",
    description: "Checks an online store before you buy: how old the site is, the company's CNPJ and addresses that imitate big brands.",
    version: "1.0.0",
    icon: "apps/shopcheck/icon-128.png",
    enabledByDefault: true,
    popup: "apps/shopcheck/popup.html",
    background: "apps/shopcheck/background.js",
    translations: "apps/shopcheck/translations.js",
    content: [{
      js: ["core/i18n.js", "apps/shopcheck/translations.js", "apps/shopcheck/page.js"],
      matches: ["http://*/*", "https://*/*"],
      excludeMatches: CALL_SITES,
      runAt: "document_idle"
    }]
  },
  {
    id: "renewals",
    name: "Renewals",
    description: "Your subscriptions and free trials in one list: monthly total, price increases and a reminder before each charge.",
    version: "1.0.0",
    icon: "apps/renewals/icon-128.png",
    enabledByDefault: true,
    popup: "apps/renewals/popup.html",
    background: "apps/renewals/background.js",
    translations: "apps/renewals/translations.js"
  },
  {
    id: "siteclock",
    name: "SiteClock",
    description: "How much time you spend on each site, with daily limits and focus sessions. Nothing leaves your computer.",
    version: "1.0.0",
    icon: "apps/siteclock/icon-128.png",
    enabledByDefault: false,
    popup: "apps/siteclock/popup.html",
    background: "apps/siteclock/background.js",
    translations: "apps/siteclock/translations.js",
    content: [{
      js: ["core/i18n.js", "apps/siteclock/translations.js", "apps/siteclock/page.js"],
      matches: ["http://*/*", "https://*/*"],
      excludeMatches: CALL_SITES,
      runAt: "document_start"
    }]
  },
  {
    id: "popout",
    name: "PopOut",
    description: "Floats the video from any page in a small window that stays on top, so you keep watching while you use other programs.",
    version: "1.0.0",
    icon: "apps/popout/icon-128.png",
    enabledByDefault: true,
    popup: "apps/popout/popup.html",
    background: "apps/popout/background.js",
    translations: "apps/popout/translations.js"
  },
  {
    id: "cleanlink",
    name: "CleanLink",
    description: "Copy and share links without trackers: removes tracking codes, opens redirect links and shortens store links.",
    version: "1.0.0",
    icon: "apps/cleanlink/icon-128.png",
    enabledByDefault: false,
    popup: "apps/cleanlink/popup.html",
    background: "apps/cleanlink/background.js",
    translations: "apps/cleanlink/translations.js",
    content: [{
      js: ["core/i18n.js", ...["translations.js", "cleaner.js", "toast.js", "page.js"].map(f => "apps/cleanlink/" + f)],
      matches: ["http://*/*", "https://*/*"],
      excludeMatches: CALL_SITES,
      runAt: "document_idle"
    }]
  },
  {
    id: "sitenotes",
    name: "SiteNotes",
    description: "A sticky note for each site that comes back when you return to it. Notes stay on your computer.",
    version: "1.0.0",
    icon: "apps/sitenotes/icon-128.png",
    enabledByDefault: false,
    popup: "apps/sitenotes/popup.html",
    background: "apps/sitenotes/background.js",
    translations: "apps/sitenotes/translations.js",
    content: [{
      js: ["core/i18n.js", "apps/sitenotes/translations.js", "apps/sitenotes/shared.js", "apps/sitenotes/page.js"],
      matches: ["http://*/*", "https://*/*"],
      excludeMatches: CALL_SITES,
      runAt: "document_idle"
    }]
  },
  {
    id: "fullshot",
    name: "FullShot",
    description: "Captures a whole web page, not just the visible part, and saves it as a PNG image or a PDF.",
    version: "1.0.0",
    icon: "apps/fullshot/icon-128.png",
    enabledByDefault: false,
    popup: "apps/fullshot/popup.html",
    background: "apps/fullshot/background.js",
    translations: "apps/fullshot/translations.js"
  },
  {
    id: "gist",
    name: "Gist",
    description: "A quick summary of any page, without AI, and a private memory of the pages you read so you can find them again. Nothing leaves your computer.",
    version: "1.0.0",
    icon: "apps/gist/icon-128.png",
    enabledByDefault: false,
    popup: "apps/gist/popup.html",
    background: "apps/gist/background.js",
    translations: "apps/gist/translations.js",
    content: [{
      js: ["apps/gist/page.js"],
      matches: ["http://*/*", "https://*/*"],
      excludeMatches: CALL_SITES,
      runAt: "document_idle"
    }]
  }
]);
