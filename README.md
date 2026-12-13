# Toolbelt

A Chrome extension that holds several apps. Click its icon to see the app grid; turn each app on or off in **Manage apps**. New versions arrive on their own, signed.

- **Use it**: [install, step by step with pictures](#install)
- **Create a new app**: [step by step](CONTRIBUTING.md#create-a-new-app)
- **Change an existing app**: [step by step](CONTRIBUTING.md#change-an-existing-app)

Free, no ads, no accounts, no tracking. Your data stays on your computer.

## Install

Windows (64-bit) with Chrome, Edge or Brave. No administrator password. It takes about two minutes.

**With one command.** Open PowerShell (Start menu, type `PowerShell`), paste this line and press Enter:

```powershell
irm https://raw.githubusercontent.com/HerbertJulio/toolbelt/main/install.ps1 | iex
```

It downloads the latest `Toolbelt-Setup.zip`, checks it against the SHA-256 that GitHub publishes for it and runs the same installer as `INSTALL.cmd`. Then continue from step 4 below. From cmd or the Run box (Win+R), use:

```bat
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/HerbertJulio/toolbelt/main/install.ps1 | iex"
```

With Node.js installed, from any terminal (no clone needed):

```bash
npx github:HerbertJulio/toolbelt
```

Inside a clone of this repository: `npm run setup`. Both accept `--no-browser`, `--no-update` and `--destination <folder>` (with `npm run setup`, put `--` before them).

Or step by step, with pictures:

**1. Download Toolbelt.**

<a href="https://github.com/HerbertJulio/toolbelt/releases/latest/download/Toolbelt-Setup.zip"><img src="docs/images/install/01-download.png" width="528" alt="Download Toolbelt: Toolbelt-Setup.zip, for Windows, free"></a>

**2. Open `Toolbelt-Setup.zip` from your Downloads and double-click `INSTALL.cmd`.** If Windows asks "Do you want to run this file?", click **Run**.

![File Explorer with Toolbelt-Setup.zip open and INSTALL.cmd highlighted](docs/images/install/02-open-zip.png)

**3. If "Windows protected your PC" appears, click More info, then Run anyway.** Windows shows this for programs without a paid signature.

![Windows protected your PC: click More info, then Run anyway](docs/images/install/03-smartscreen.png)

**4. Wait a few seconds.** A window installs Toolbelt and opens a guide in Chrome. Leave it open.

![The installer window with its four steps](docs/images/install/04-installer.png)

**5. Follow the guide.** It repeats the steps below and changes to "All set" by itself at the end.

![The guide page in Chrome, waiting for Toolbelt](docs/images/install/05-guide.png)

**6. Open a new tab, paste `chrome://extensions` (it is already copied) and turn on Developer mode.**

![The Developer mode switch in the top-right corner of chrome://extensions](docs/images/install/06-developer-mode.png)

**7. Click Load unpacked.**

![The Load unpacked button](docs/images/install/07-load-unpacked.png)

**8. Paste the folder in the Folder box and click Select Folder.** The guide's **Copy path** button copies it. It looks like `C:\Users\Ana\AppData\Local\Programs\Toolbelt\extension`.

![The folder window with the Toolbelt extension folder pasted](docs/images/install/08-select-folder.png)

**9. Toolbelt shows up in the list.** The installer window says "Installation complete": press Enter to close it.

![The Toolbelt card in chrome://extensions](docs/images/install/09-toolbelt-card.png)

**10. Pin Toolbelt: click the puzzle piece, then the pin next to Toolbelt.**

<img src="docs/images/install/10-pin.png" width="472" alt="The Extensions menu: click the puzzle piece, then the pin next to Toolbelt">

**11. Click the Toolbelt icon to open your apps.** Turn each app on or off in **Manage apps**.

<img src="docs/images/install/11-apps.png" width="480" alt="The Toolbelt icon in the toolbar and its app grid">

Done. Updates arrive on their own, and you can delete the .zip. The installer and the guide speak Portuguese when Windows and Chrome do.

If the installer asks you to extract the .zip first: right-click it, choose **Extract All**, and open `INSTALL.cmd` in the folder that appears.

To remove it: **Settings > Apps > Installed apps > Toolbelt > Uninstall**, then remove the extension in `chrome://extensions`.

More about each app, updates and problems: [package/README.md](package/README.md).

## Apps

| App | What it does |
| --- | --- |
| **ClipSaver** | Downloads videos from YouTube, Instagram, TikTok, Facebook, LinkedIn and thousands of other sites, with a **Download** button next to each video. |
| **PriceTrail** | Price history on product pages, a fair-price verdict, the same product in other stores, and an alert when a followed product gets cheaper. |
| **Briefing** | News on the topics you choose, from the main outlets, with a daily summary. |
| **ShopCheck** | Checks a store before you buy: how old the site is, the company's CNPJ and addresses that imitate big brands. |
| **Renewals** | Your subscriptions and free trials, the monthly total and a reminder before each charge. |
| **SiteClock** | Time spent per site, daily limits and focus sessions (off until you turn it on). |
| **PopOut** | Floats the video of any page in a small window that stays on top of other programs. |
| **CleanLink** | Copies links without trackers: removes tracking codes, opens redirect links and shortens store links. |
| **SiteNotes** | A sticky note for each site that comes back when you return to it. |
| **FullShot** | Captures a whole page, not just the visible part, as a PNG image or a PDF. |
| **Gist** | A quick summary of any page without AI, and a private memory of the pages you read so you can find them again. |

Each app lives in its own folder: `package/extension/apps/<app>/`.

## Develop

- Add or change an app through a pull request: [CONTRIBUTING.md](CONTRIBUTING.md). Every pull request runs an automatic security check.
- Fix a text or a small thing right on GitHub, without installing anything: [CONTRIBUTING.md](CONTRIBUTING.md#fix-a-text-or-small-thing-without-installing-anything).
- How the extension works inside and how the maintainer publishes a version: [dev/README.md](dev/README.md).

The `package/tools` folder (yt-dlp, FFmpeg, Deno and portable Python) is not in the repository. Without it, `INSTALL.cmd` downloads each tool and checks its published SHA-256.
