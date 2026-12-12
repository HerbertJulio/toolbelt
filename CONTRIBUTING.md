# Contributing a new app to Toolbelt

This guide is written so that a person **or an AI assistant** can add a new app to
Toolbelt through a pull request. Read it fully before writing code. If you are an AI
assistant, treat every rule here as mandatory and do not invent steps that are not
described in this repository.

Toolbelt is a Chrome extension (Manifest V3) that holds several small apps behind one
icon. Everything ships as a single signed package; a new app does not install itself
from the internet, it travels inside a new version of the package. See
[`dev/README.md`](dev/README.md) for the full design and the publishing flow — this file
only covers how to get a new app merged.

## What an app is

- Plain HTML, CSS and JavaScript. **No build step, no bundler, no npm packages, no
  TypeScript.** The files you write are the files that ship.
- **No remote code and no CDNs.** Manifest V3 forbids it and so do we. Charts and icons
  are your own inline SVG. No `<script src="http...">`, no loading code at runtime.
- Each app lives only in `package/extension/apps/<id>/`. It must not change another
  app's files or read another app's data.
- An app can have a toolbar popup, a background script that runs in the shared service
  worker, page scripts injected into web pages, and a side panel. All are optional.

## Before you start

1. Install [Node.js](https://nodejs.org) (only for `node --check`) and Python 3.
2. Load the extension so you can try it:
   - Open `chrome://extensions`, turn on **Developer mode**.
   - Click **Load unpacked** and pick `package/extension`.
   - Use a **separate Chrome profile** for this, because the installed Toolbelt and this
     folder share the same extension ID and Chrome will not load both in one profile.
3. Read these files, in this order:
   - `dev/README.md` — sections **Add a new app**, the **Hub API** table, **Page
     scripts**, **Translations**.
   - `package/extension/core/apps.js` — the app registry and the shape of an entry.
   - `package/extension/core/background.js` — how app backgrounds load and what `Hub`
     offers.
   - `package/extension/apps/clipsaver/popup.html` and `popup.css` — the visual language
     to match (dark theme, the CSS variables, the header).

## Steps to add an app

1. **Branch.** Never work on `main`. Create a branch such as `feat/<id>-app`.
2. **Create the folder** `package/extension/apps/<id>/`. The `<id>` is lowercase letters,
   digits and hyphens, and it is also the folder name. Add icons
   `icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png`.
3. **Write the app** following the conventions below. Keep all of it inside your folder.
4. **Register it** in `package/extension/core/apps.js` with one entry (`id`, `name`,
   `description`, `version`, `icon`, `enabledByDefault`, and whichever of `popup`,
   `background`, `content`, `panel`, `translations` you use).
5. **Bump the package version** in `package/extension/manifest.json` (for example 6.2.0
   to 6.3.0).
6. **Translate** every user-visible string into Brazilian Portuguese in
   `apps/<id>/translations.js` (see below).
7. **Run the checks locally** (next section) until they pass.
8. **Open a pull request** against `main`. Describe what the app does, which pages it
   touches, and any network request it makes and why.

A maintainer holds the signing key and publishes the release; your PR does not publish
anything. Do not add release assets, catalogs, or anything under `dev/out/`.

## The rules the automated check enforces

Every pull request runs **Security check** (GitHub Actions, see
[`.github/workflows/security-check.yml`](.github/workflows/security-check.yml)). It runs
`node --check` on all JavaScript and then `python dev/security_check.py`, and it scans the
history for leaked secrets. A finding marked **ERROR** blocks the merge; a **WARN** is
shown for a human to judge. Run the same script before you push:

```
python dev/security_check.py
```

What it blocks (ERROR):

- **Attribution.** No "Claude", "Anthropic", "Copilot", "Generated with", or any
  AI/co-author credit anywhere in `package/`. All code, comments, UI text and docs are in
  English; Portuguese appears only as values in a `translations.js` file (and as
  match-only words inside regular expressions). Commit messages and the PR description are
  English too, with no co-author trailer.
- **Secrets.** No private keys, tokens, passwords or credentials in the code or history.
  The signing key never goes in the repository.
- **Remote or dynamic code.** No `eval`, no `new Function`, no string arguments to
  `setTimeout`/`setInterval`, no `document.write`, no building code from fetched text, no
  `import()` or `importScripts()` of a URL.
- **Manifest safety.** The extension `key` must not change (changing it breaks every
  install). The content security policy must not be loosened (no `unsafe-eval`,
  `unsafe-inline`, `wasm-unsafe-eval`, no remote script host). No `externally_connectable`.
  No permission outside the project's allowlist, and host permissions stay `http`/`https`.
- **Known exfiltration sinks.** No request to a paste bin, a chat webhook (Discord,
  Telegram, Slack), a request-capture service, a tunnel host, or similar. User data and
  the pages a user visits must stay on the user's machine or go only to the site the user
  is already on.
- **Unexpected files.** No executables or libraries (`.exe`, `.dll`, `.wasm`, …), no
  `package.json` or lockfile, no minified blob checked in as an app file.

What it warns about (WARN, a human decides):

- `.innerHTML` / `insertAdjacentHTML` assignments (use `textContent` and `createElement`
  with site data; see the conventions).
- Writing to `chrome.storage` keys outside your own `<id>/` prefix.
- Every hard-coded external host your app contacts — listed so the reviewer can confirm
  each one is expected.
- Reading `document.cookie` or using `chrome.cookies`.

## App conventions (summary)

The full list is in `dev/README.md`. The essentials:

- **Background script**: wrap the file in `(() => { "use strict"; … })();`. Use
  `const APP = "<id>";`. Call `Hub.register(APP, {enable, disable})`, and check
  `Hub.isEnabled(APP)` in every message, alarm and notification handler. All apps share
  one `chrome.runtime.onMessage`: ignore messages whose `op` is not yours, and check the
  sender (`s.id === chrome.runtime.id`). There is no DOM in the service worker — parse
  HTML/JSON with string and regex code. Network calls use
  `fetch(url, {credentials: "omit", cache: "no-store"})` with an `AbortController`
  timeout of about 15 seconds.
- **Prefixes**: storage keys `"<id>/…"`, message ops `"<id>.…"`, notification ids
  `"<id>/…"`, alarm names `"<id>-…"`. Keys starting with `hub/` belong to the core.
- **Popup page**: 360 px wide, the ClipSaver dark theme and CSS variables. Load
  `/core/i18n.js`, then your `translations.js`, then your script, then
  `/core/back-button.js` last. First statement of your popup script:
  `HubI18n.watch(document);`. Build DOM with `createElement`/`textContent`; never put site
  or user data into `innerHTML`. Put `translate="no"` on elements that show product
  titles, URLs, file names or other content.
- **Page script**: guard against double injection with a global marker and tear down the
  previous instance. Put your UI in a shadow root on your own host element; never restyle
  the site's own document. Respond to `{op: "hub.disable", app: "<id>"}` by removing
  everything you added. Be cheap on pages that are not relevant.
- **Translations**: `apps/<id>/translations.js` calls
  `HubI18n.add("pt", {"English text": "Texto em português", …})`. Every user-visible
  English string needs an entry, including strings built from parts (the key holds the
  `{placeholders}`). Keep app names untranslated.
- **Permissions**: there is one `manifest.json`. Avoid any permission that makes Chrome
  warn users again. If your app truly needs a new permission, say so clearly in the PR;
  the automated check will flag it for a maintainer.

## Verifying before you push

1. `node --check` on every JavaScript file you added or changed.
2. `python dev/security_check.py` with no findings (or only WARNs you have explained).
3. Load the extension unpacked, turn your app on in **Manage apps**, and exercise it —
   popup, page script, background, both English and Português.
4. Confirm your app turns fully off (no leftover UI, alarms or menus) when disabled.

A clean PR is one whose whole diff stays inside your `apps/<id>/` folder, plus the one
entry in `apps.js` and the version bump in `manifest.json`.
