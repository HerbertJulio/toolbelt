# Toolbelt: developer guide

Toolbelt is a Chrome extension (Manifest V3) that holds several apps. Everything ships as one package: the core and every app. For users, "installing" an app means turning it on in **Manage apps**. A new package version reaches everyone on its own, signed.

## Why a single package

Chrome does not let an extension download and run outside code (a Manifest V3 rule). So a new app cannot be installed from the internet into a running extension. What works: the new app goes into the package, you publish a new version, and the automatic update delivers the package to everyone. The app arrives on or off, depending on its `enabledByDefault` field.

The Chrome Web Store is not an option either: it rejects extensions that download from YouTube, and Chrome on Windows does not accept off-store extension updates without an enterprise policy. That is why the extension is loaded "unpacked" from the program folder, and the local bridge (Python) swaps the files in that folder when a new version is out.

## Folder map

```
package/                       what users get
  extension/                   the extension loaded in Chrome
    manifest.json              name Toolbelt, package version, permissions of every app
    _locales/                  manifest description and shortcut names (follow Chrome's language)
    icon-*.png                 Toolbelt icon
    core/
      apps.js                  app registry (HUB_APPS)
      log.js                   problem log (HubLog): keeps errors on this computer, sends nothing
      i18n.js                  interface language (HubI18n), English text as the key
      translations.js          core dictionary (Portuguese)
      background.js            service worker: enables/disables apps, page scripts, updates
      home.html/.css/.js       toolbar popup: app grid and Manage
      back-button.js           "All apps" button for each app's popup
    apps/
      clipsaver/               video downloader (uses the local bridge)
      pricetrail/              price history and drop alerts on product pages
      briefing/                news on chosen topics (Google News feeds)
      shopcheck/               store checks: domain age, CNPJ, look-alike addresses
      renewals/                subscriptions and free trials, charge reminders
      siteclock/               time per site, daily limits, focus sessions
      popout/                  floats the page's video in picture-in-picture
  host/
    bridge.py                  local bridge (native messaging host app.toolbelt.bridge)
    updater.py                 downloads, verifies and installs new versions
    install.ps1, uninstall.ps1, guide.html, guide/, toolbelt.ico
  INSTALL.cmd, UNINSTALL.cmd, README.md
  tools/                       portable Python, yt-dlp, FFmpeg, Deno (full installer only, not in git)
dev/
  publish.py                   builds the signed package and creates the GitHub Release
  new_app.py                   creates the skeleton of a new app and registers it
  security_check.py            security and policy checks (run by CI on every pull request)
  out/<version>/               generated files (not in git)
```

## Add a new app

Quickest start: `python dev/new_app.py <id> "<Name>"` creates steps 1 to 4 for you (add `--page` for a page script). Contributors outside the project follow [CONTRIBUTING.md](../CONTRIBUTING.md).

1. Create `package/extension/apps/<id>/`. The `<id>` uses only lowercase letters, digits and hyphens.
2. Add a 128×128 icon (`icon-128.png`) and the app's pages and scripts.
3. Add an entry to `package/extension/core/apps.js`:

```js
{
  id: "notes",
  name: "Notes",
  description: "Keep snippets from any page.",
  version: "1.0.0",
  icon: "apps/notes/icon-128.png",
  enabledByDefault: false,            // true: starts enabled
  popup: "apps/notes/popup.html",     // opens when the app is tapped in the grid (optional)
  panel: "apps/notes/panel.html",     // Chrome side panel (optional)
  background: "apps/notes/background.js",  // service worker code (optional)
  translations: "apps/notes/translations.js",  // dictionaries, see Translations (optional)
  content: [{                         // page scripts while enabled (optional)
    js: ["apps/notes/page.js"],
    matches: ["https://*/*"],
    runAt: "document_idle"
  }]
}
```

4. In the `popup` page, include the back-to-grid button after your own scripts:

```html
<script src="/core/back-button.js"></script>
```

It goes into the page's first `<header>`, and only shows when the page is inside the toolbar popup.

5. Bump `version` in `package/extension/manifest.json` and publish (see below).

### The app's background script

`background` runs in the core's service worker, loaded with `importScripts`. All scripts share one global scope, so wrap the file in a function:

```js
(() => {
  "use strict";
  const APP = "notes";

  Hub.register(APP, {
    enable({reason}) { /* create menu items, the app's alarms... */ },
    disable({reason}) { /* remove what the app created */ },
    busy: () => false   // true while work is running that must not be cut off
  });

  chrome.runtime.onMessage.addListener((m, sender, respond) => {
    if (m?.op !== "notes.save") return;   // only this app's messages
    if (!Hub.isEnabled(APP)) return;
    // ...
  });
})();
```

The global `Hub` object:

| Member | What it does |
| --- | --- |
| `Hub.ready` | Promise that resolves once the core has read its saved state. Await it before calling `isEnabled`. |
| `Hub.isEnabled(id)` | `true` if the app is on. Check it in every app event (menu, shortcut, message). |
| `Hub.register(id, {enable, disable, busy})` | `enable` and `disable` receive `{reason}`: `"user"` (switch in Manage) or `"install"` (install, update or reload). |
| `Hub.app(id)` | The app's entry from `apps.js`. |
| `Hub.url(path)` | `chrome-extension://` URL of a file in the extension. |
| `Hub.openPanel(id, windowId)` | Opens the app's side panel. Call it straight from the click (Chrome requires the user gesture). |
| `Hub.callBridge(request)` | Sends a request to the local bridge (`bridge.py`). A new bridge operation requires changing `bridge.py`. |
| `Hub.idle()` | Call it when a long job ends: if a new version was waiting, it goes live now. |

Rules for every app:

- **Messages**: all apps share the same `chrome.runtime.onMessage`. Prefix `op` with the app id (`notes.save`). Ops starting with `hub.` belong to the core.
- **Storage**: prefix `chrome.storage` keys with the app id (`notes/list`). `hub/...` keys belong to the core.
- **Permissions and shortcuts**: there is one `manifest.json`. An app that needs a new permission or keyboard shortcut changes Toolbelt's manifest. A permission with a warning makes Chrome ask everyone again; avoid it.
- **Chrome menus**: create them in `enable` and remove them in `disable`. Ids must be unique across all apps.

### Page scripts

The core registers the `content` scripts when the app is turned on and unregisters them when it is turned off. When turning on, it also injects the scripts into tabs that are already open, with no reload. So:

- **Guard against double injection.** Keep a global marker and tear down the previous instance, like `apps/clipsaver/player.js` does with `globalThis.__clipSaver`.
- **Tear down when turned off.** The core sends `{op: "hub.disable", app: "<id>"}` to every tab. Respond by removing everything the script added to the page:

```js
chrome.runtime.onMessage.addListener(m => {
  if (m?.op === "hub.disable" && m.app === "notes") tearDown();
});
```

### Translations

The interface language is a Toolbelt setting (**Manage apps → Language**: Automatic, English or Português), stored in `hub/prefs.language`. `core/i18n.js` defines `HubI18n`. Code and HTML stay in English: English text is the key, and each app ships a dictionary.

- **Dictionary**: `apps/<id>/translations.js` calls `HubI18n.add("pt", {"English text": "Texto em português"})`. Keys may hold placeholders: `"{n} notes"` matches `"3 notes"`. Point `translations` in `apps.js` at it: the service worker and the toolbar popup load it.
- **Pages**: load `/core/i18n.js` and your `translations.js` before your scripts, then call `HubI18n.watch(document)`. Every text node and every `title`, `placeholder`, `aria-label` and `alt` is translated, also text added later, and again when the language changes.
- **Page scripts**: list `core/i18n.js` and your `translations.js` first in `content.js`, then call `HubI18n.watch(root)` on your own UI roots only, never on the site's document.
- **User and site text**: put `translate="no"` on elements that show titles, file names, paths or URLs.
- **Text outside the DOM** (notifications, Chrome menus, `chrome.action` titles): use `HubI18n.t("Text {name}", {name})`. Rebuild it in `HubI18n.onChange(fn)`.
- **Never read displayed text back** to decide something: the screen shows the translation. Keep the value in a variable.
- `HubI18n.locale()` gives `"en-US"` or `"pt-BR"` for `toLocaleString` and `Intl`.

## Test in your Chrome

The installed Toolbelt and the `package/extension` folder share the same key, so the same ID. Chrome does not load both in the same profile. To test changes:

- **Simple way**: in a separate Chrome profile, load `package/extension` unpacked. The bridge registered in Windows serves both profiles.
- **Test updates offline**:
  1. Bump the version and run `python publish.py build --local --notes "test"`.
  2. In the installed program folder, create `update-test.json` with the path to the generated catalog:

     ```json
     {"catalog": "file:///C:/Users/.../dev/out/6.0.1/catalog.json"}
     ```

  3. In Toolbelt, open **Manage apps → Check for updates now**.
  4. Delete `update-test.json` afterwards. The signature is still required in this mode.

## Smoke test

`dev/smoke_test.js` loads the extension in Chromium, turns every app on, opens every app page and a few local test sites, and fails on any script error, including entries in the problem log. CI runs it on every pull request (`.github/workflows/smoke-test.yml`). To run it here, see the comment at the top of the file. It needs `playwright-core`, which stays out of the repository.

## Publish a new version

Once, on each computer that publishes:

```
gh auth login
python publish.py key        (only if the key does not exist yet; see the warning below)
```

For each version:

1. Bump `version` in `package/extension/manifest.json` (for example from 6.0.0 to 6.0.1). If an app changed, bump its `version` in `apps.js` too.
2. From the `dev` folder, run:

```
python publish.py release --notes "What changed, in one or two sentences."
```

To try a version with a few people first, publish it as a pre-release. Only users with **Manage apps → Updates → Test versions (beta)** receive it; everyone else, and the `Toolbelt-Setup.zip` link, keep the latest stable Release. When it works well, promote the same version, without building again:

```
python publish.py release --beta --notes "What changed."
python publish.py promote 6.6.0
```

The beta channel reads the repository's Release list from the GitHub API (no sign-in) and takes the highest version that has a `catalog.json`, pre-releases included. The catalog signature is checked the same way. A broken pre-release is fixed by publishing a higher version, also as `--beta`.

The script checks the syntax of all JavaScript, builds `toolbelt-<version>.zip`, signs `catalog.json` and creates the `v<version>` Release in the `CATALOG` repository (in `host/updater.py`), marked as latest. Everyone with Toolbelt receives it at the next update check (every 3 hours by default, set in **Manage apps → Updates**), or right away with **Check for updates now**. The notes show up in **Manage apps → Updates**.

Every Release also carries `Toolbelt-Setup.zip`, the whole package with the tools, for people who do not have Toolbelt yet. Its name never changes, so https://github.com/HerbertJulio/toolbelt/releases/latest/download/Toolbelt-Setup.zip always gives the newest one (the README links to it). The one-command install (`install.ps1` at the repository root, served from the `main` branch) downloads that same asset through the GitHub API and checks the SHA-256 digest GitHub publishes for it, so it needs no change when you publish. The build stops if `package/tools` is missing: copy the tools there first. `--full` is no longer needed and still accepted. `--target <branch>` tags a branch other than the default one.

### What an update can and cannot change

- It replaces the whole extension folder, the `host` files (`.py`, `.ps1`, `.html`, `.ico`, guide pictures) and `INSTALL.cmd`, `UNINSTALL.cmd` and `README.md`. The list is `ALLOWED` in `updater.py`.
- It never touches `tools`, `cookies.txt`, `download-folder.txt` or the bridge registration. A new tool or a registration change requires the installer.
- It only installs a version higher than the installed one. An update cannot roll back: fix it and publish a higher version.
- It refuses a package with a different manifest `key`, or without `bridge.py` or `updater.py`.
- It keeps the previous version in `.update/previous` and restores it if the swap fails midway.

## The signing key

The private key is in `%USERPROFILE%\.toolbelt\signing-key.txt` (or the path in the `TOOLBELT_SIGNING_KEY` environment variable). The matching public key is `PUBLIC_KEY` in `host/updater.py`, shipped with every install.

- **Back up the private key** somewhere safe (password manager, a USB drive kept away). Without it, existing installs accept no new version, and everyone would have to run the installer by hand again.
- **Never** put the key in the repository, an email or a chat. Whoever has the key can publish code that runs on every computer with Toolbelt.
- If the key leaks: create another one with `python publish.py key` in a new file, publish a full installer with the new public key and ask everyone to run INSTALL.cmd.

### Problem log

`core/log.js` defines `HubLog`. The service worker loads it first, and every extension page loads `/core/log.js` before `/core/i18n.js`. It records uncaught errors, unhandled rejections, `console.error` and, on pages, any element shown with the `bad` class. Entries live in `chrome.storage.local` under `hub/log` (300 at most; the same message within a minute only raises its count).

- **Record your own failures** with `HubLog.add({level: "error", app: "<id>", msg})` in background scripts, for example a failed download or a read error. Pages may call it too.
- **Everything is scrubbed**: URLs keep only origin and path, and Windows user folders become `<user>`. Still, never log cookies, tokens or page text.
- **Manage → Help** builds the report with `{op: "hub.report"}` and clears the list with `{op: "hub.logClear"}`.

New pages must load `/core/log.js`, or their errors stay out of the report.

## Things that never change

- **Extension ID** `bjpgfhbhlnjhnffkajdionbkcgilelaa`, set by the manifest `key`. Changing the `key` creates another extension and breaks the bridge and updates.
- **Bridge name** `app.toolbelt.bridge`. The Windows registration uses this name.
- **Extension folder** of existing installs. Chrome remembers the path of the loaded extension; `install.json` in the program folder records it (`extensionDir`), and the installer and updater write there. When a browser already loads the extension from a folder with the bridge next to it, the installer updates that folder, so users never have to load the extension again.

## Limits

- Third-party extensions from the Chrome Web Store cannot go inside Toolbelt. Each app must be written for it, inside this package.
- Everything runs in one service worker. An error in one app's background script does not take down the others (the core loads each one inside a `try`), but an infinite loop freezes all of them.
- ClipSaver's page scripts keep a few Portuguese and Spanish words inside regular expressions that match the sites' own labels (for example LinkedIn's "Copy link to post" menu item shown in Portuguese). They are matching data, not text Toolbelt shows.
