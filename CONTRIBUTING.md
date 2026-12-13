# Create or change a Toolbelt app

Anyone can propose a new app for Toolbelt, or a fix or improvement to an existing one:
write it (with or without an AI assistant), open a pull request, and the maintainer
reviews and merges it. An automatic security check runs on every pull request before
anything is merged.

- [Fix a text or small thing without installing anything](#fix-a-text-or-small-thing-without-installing-anything)
- [Create a new app](#create-a-new-app)
- [Change an existing app](#change-an-existing-app)
- [Prompt for your AI assistant](#prompt-for-your-ai-assistant)
- [What the security check blocks](#what-the-security-check-blocks)

Toolbelt is a Chrome extension (Manifest V3) that holds small apps behind one icon. Every
app is plain HTML, CSS and JavaScript: **no build step, no npm packages, no frameworks**.
Apps ship inside the next Toolbelt version, which updates itself on everyone's computer,
so the rules below are strict on purpose.

Toolbelt is free, has no ads, no accounts and no tracking. Apps follow the same idea:
**no payments, no analytics, and the user's data stays on their own computer.**

## Fix a text or small thing without installing anything

For a typo, a better translation or a sentence in the docs, GitHub's website is enough. You
only need a free [GitHub account](https://github.com/signup).

1. **Open the file on GitHub** and click the **pencil** (Edit this file). Portuguese texts
   are in each app's `translations.js`, in `package/extension/apps/<app>/`. If GitHub asks,
   click **Fork this repository**.

   ![The pencil button on a file page on GitHub](docs/images/contribute/quick-1-pencil.png)

2. **Make the change** in the editor.
3. Click **Commit changes...**, write in English what you changed, and click
   **Propose changes**.

   ![The Propose changes window with a commit message](docs/images/contribute/quick-2-propose-changes.png)

4. Click **Create pull request**, say what you changed and why, and click
   **Create pull request** again.

   ![The Comparing changes page with the Create pull request button](docs/images/contribute/quick-3-create-pull-request.png)

That is all: the security check runs and the maintainer reviews it
([what happens next](#after-you-open-the-pull-request)).

## Create a new app

You need a GitHub account, [Git](https://git-scm.com) (or
[GitHub Desktop](https://desktop.github.com)), [Python 3](https://www.python.org) and
[Node.js](https://nodejs.org). Windows, macOS or Linux all work for writing an app.

1. **Fork** this repository on GitHub (the **Fork** button, top right) and clone your fork.

   ![The Fork button on the repository page](docs/images/contribute/01-fork.png)

2. **Create a branch** for your app, for example `app/notes`:

   ```sh
   git checkout -b app/notes
   ```

3. **Create the skeleton** with one command. It makes the app's folder (popup, background
   script, Portuguese dictionary, placeholder icons) and registers the app, turned off:

   ```sh
   python dev/new_app.py notes "Notes" --description "Keep notes for each site." --tagline "Notes for any site"
   ```

   Add `--page` if your app needs to run on web pages, and `--accent "#ffb86b"` to pick
   its color.

   <img src="docs/images/contribute/02-new-app.png" width="960" alt="A terminal running dev/new_app.py and its output">

4. **Build the app** in `package/extension/apps/<id>/`. If you use an AI assistant, paste
   the prompt in [the next section](#prompt-for-your-ai-assistant).
5. **Try it in Chrome**: open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked** and pick the `package/extension` folder. Use a separate Chrome profile
   if you already have Toolbelt installed. Open Toolbelt → **Manage apps**, turn your app
   on, and use it in English and in Português (**Manage apps → Language**).

   ![The Load unpacked button in chrome://extensions](docs/images/install/07-load-unpacked.png)

   <img src="docs/images/contribute/03-manage-apps.png" width="400" alt="Manage apps with the switch of the new Notes app turned on">

6. **Run the checks** until they pass:

   ```sh
   python dev/security_check.py --base origin/main
   ```

   It must end with `0 error(s)` and `Security check passed.`

   <img src="docs/images/contribute/04-security-check.png" width="960" alt="A terminal running dev/security_check.py: 0 errors, security check passed">

7. **Commit and push** your branch to your fork:

   ```sh
   git add package/extension
   git commit -m "feat(notes): keep notes for each site"
   git push -u origin app/notes
   ```

8. **Open the pull request**: GitHub shows a **Compare & pull request** button on your fork.
   Fill in the checklist in the description. The security check runs by itself; the
   maintainer reviews, asks for changes if needed, merges, and publishes the next version.

   ![The Compare & pull request button on your fork](docs/images/contribute/05-compare-pull-request.png)

Do not change the version numbers (`manifest.json`, `apps.js`): the maintainer sets them
when publishing. Do not add release files.

## Change an existing app

Fixes and improvements to an app follow the same path, without the skeleton.

1. **Fork** this repository and clone your fork (step 1 above).
2. **Create a branch** named after the app and the change:

   ```sh
   git checkout -b fix/pricetrail-kabum-price
   ```

3. **Find the app's folder** in `package/extension/apps/`:

   | App | Folder |
   | --- | --- |
   | ClipSaver | `clipsaver/` |
   | PriceTrail | `pricetrail/` |
   | Briefing | `briefing/` |
   | ShopCheck | `shopcheck/` |
   | Renewals | `renewals/` |
   | SiteClock | `siteclock/` |
   | PopOut | `popout/` |
   | CleanLink | `cleanlink/` |
   | SiteNotes | `sitenotes/` |
   | FullShot | `fullshot/` |
   | Gist | `gist/` |

   Inside it: `background.js` runs in the extension's background, `popup.html`/`.css`/`.js`
   is the window that opens from the Toolbelt grid, `page.js` (when present) runs on web
   pages, and `translations.js` holds the Portuguese texts.
4. **Make the change** in that folder only. Every new or changed English text the user
   sees needs its Portuguese entry in `translations.js`.
5. **Try it in Chrome** (step 5 above). After each change, click the reload arrow on the
   Toolbelt card in `chrome://extensions`, then reload the web page you test on.
6. **Run the checks**, **commit**, **push** and **open the pull request** (steps 6 to 8
   above). Use a commit message like `fix(pricetrail): read the KaBuM price again`.

Keep one app per pull request. ClipSaver also uses a small Windows program (the bridge in
`package/host/`) to run yt-dlp and FFmpeg; changes there, and in `package/extension/core/`,
`dev/` and `.github/`, are for the maintainer only: the security check blocks them in
pull requests from outside. If an app needs one of them changed, open an issue that
explains why.

## Prompt for your AI assistant

Copy this into your AI coding assistant (for example in your editor), with your idea at
the end:

```text
You are adding a new app to Toolbelt, a Chrome MV3 extension in this repository.
Read CONTRIBUTING.md and dev/README.md fully before writing code, and follow every rule.
The app skeleton already exists in package/extension/apps/<id>/ (created by dev/new_app.py);
build the app there and keep all changes inside that folder, plus its entry in
package/extension/core/apps.js if you need to change it. Plain HTML/CSS/JavaScript only:
no npm, no build step, no external libraries, no remote code, no eval, no innerHTML with
page or user data. All code and comments in English; every user-visible text also gets a
Brazilian Portuguese entry in the app's translations.js. Nothing the user does may leave
their computer except requests the app clearly needs, to the sites it names. When done,
run `node --check` on every JavaScript file and `python dev/security_check.py --base origin/main`,
and fix every ERROR.

My app idea: <describe what the app should do>
```

## What the security check blocks

The check (`.github/workflows/security-check.yml`) runs `node --check` on all JavaScript,
`dev/security_check.py`, and a secret scanner (gitleaks). It always uses the checker from
the main branch, so a pull request cannot change the rules for itself. An **ERROR** blocks
the merge; a **WARN** is shown for the maintainer to judge.

Blocked (ERROR):

- **Changing maintainer-only files**: `.github/`, `dev/`, `package/host/` (the local
  bridge), `package/extension/core/` (except your entry in `core/apps.js`), installer
  scripts, git settings. Ask in an issue if your app needs a change there.
- **Secrets**: private keys, tokens, passwords, credentials, in files or in history.
- **Remote or dynamic code**: `eval`, `new Function`, string `setTimeout`/`setInterval`,
  `document.write`, `import()`/`importScripts()` of a URL.
- **Manifest tampering**: a changed extension key, a weaker content security policy,
  `externally_connectable`, dangerous permissions (`debugger`, `proxy`, `management`…).
- **Sending data to collection points**: paste sites, chat webhooks (Discord, Telegram,
  Slack), request catchers, tunnels.
- **Unexpected files**: executables, libraries, `package.json` or lockfiles.
- **AI or co-author credit** anywhere in `package/`. Write commits and the pull request in
  English, without co-author lines.

Shown for review (WARN): any new permission, manifest or `_locales` change, `innerHTML`
with dynamic content, cookie access, `hub/` storage keys from an app, changes to more than
one app, and every external host an app talks to.

## App rules in short

The details are in [`dev/README.md`](dev/README.md) (**Add a new app**, the **Hub API**,
**Page scripts**, **Translations**). The skeleton already follows them.

- **One folder**: everything in `package/extension/apps/<id>/`. Do not edit other apps.
- **Names start with your id**: storage keys `"<id>/…"`, messages `"<id>.…"`,
  notifications `"<id>/…"`, alarms `"<id>-…"`.
- **Background script**: stays inside `(() => { … })();`, registers with `Hub.register`,
  checks `Hub.isEnabled(APP)` in every handler, ignores other apps' messages and checks the
  sender. No DOM there: parse text with string and regex code. Network requests use
  `fetch(url, {credentials: "omit", cache: "no-store"})` with a timeout.
- **Popup**: 360 px wide, dark theme (the skeleton's CSS variables), scripts in this order:
  `/core/i18n.js`, your `translations.js`, your script, `/core/back-button.js`. Build the
  page with `createElement`/`textContent`; mark titles and URLs from sites with
  `translate="no"`.
- **Page script**: UI only inside your own shadow root, one copy at a time, and remove
  everything when the core sends `{op: "hub.disable", app: "<id>"}`.
- **Translations**: every English text the user sees has a Portuguese entry in
  `translations.js`; a text built from parts uses one key with `{placeholders}`.
- **Privacy**: keep the user's data in `chrome.storage.local`. Never send page content,
  browsing history, e-mail, payment or card data anywhere. If your app talks to a server,
  say which and why in the pull request.
- **Free**: no paid APIs, no API keys the user must buy, no payments or ads.

## After you open the pull request

1. The **Security check** runs. If it fails, open its log, fix the ERRORs, and push again
   to the same branch: the check runs again. A green check means it passed:

   ![A passed Security check run on GitHub](docs/images/contribute/06-security-check-passed.png)

2. The maintainer reviews the code, tries the app, and may ask for changes.
3. When it is merged, the maintainer publishes a new Toolbelt version. Everyone with
   Toolbelt receives your app (turned off until each person turns it on).
