# Toolbelt

A Chrome extension that holds several apps. Click its icon to see the app grid; turn each app on or off in **Manage apps**. New versions arrive on their own, signed.

- **Use it**: [install in 5 steps](#install)
- **Create a new app**: [step by step](CONTRIBUTING.md#create-a-new-app)
- **Change an existing app**: [step by step](CONTRIBUTING.md#change-an-existing-app)

Free, no ads, no accounts, no tracking. Your data stays on your computer.

## Install

Windows only (64-bit), with Chrome, Edge or Brave. No administrator password needed.

1. Download `Toolbelt-<version>-installer.zip` from the [latest release](https://github.com/HerbertJulio/toolbelt/releases/latest).
2. Right-click the .zip, choose **Extract All**, and open the extracted folder.
3. Open **INSTALL.cmd**. If **Windows protected your PC** appears, click **More info** and then **Run anyway**. It takes a few seconds and opens a guide in your browser.
4. Follow the guide for the last step, which Chrome does not let any program do by itself: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the folder the guide shows (`%LOCALAPPDATA%\Programs\Toolbelt\extension`).
5. Pin Toolbelt: click the puzzle piece in the Chrome toolbar and then the pin next to **Toolbelt**.

Done. Updates arrive on their own. You can delete the .zip and the extracted folder.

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

Each app lives in its own folder: `package/extension/apps/<app>/`.

## Develop

- Add or change an app through a pull request: [CONTRIBUTING.md](CONTRIBUTING.md). Every pull request runs an automatic security check.
- How the extension works inside and how the maintainer publishes a version: [dev/README.md](dev/README.md).

The `package/tools` folder (yt-dlp, FFmpeg, Deno and portable Python) is not in the repository. Without it, `INSTALL.cmd` downloads each tool and checks its published SHA-256.
