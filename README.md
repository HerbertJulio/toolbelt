# Toolbelt

A Chrome extension that holds several apps. Click its icon to see the app grid; turn each app on or off in **Manage apps**. New versions arrive on their own, signed.

Apps:

- **ClipSaver**: downloads videos from YouTube, Instagram, TikTok, Facebook, LinkedIn and thousands of other sites, with a **Download** button next to each video.
- **PriceTrail**: price history on product pages, a fair-price verdict, and an alert when a followed product gets cheaper.
- **Briefing**: news on the topics you choose, from the main outlets, with a daily summary.
- **ShopCheck**: checks a store before you buy: how old the site is, the company's CNPJ and addresses that imitate big brands.
- **Renewals**: your subscriptions and free trials, the monthly total and a reminder before each charge.
- **SiteClock**: time spent per site, daily limits and focus sessions (off until you turn it on).
- **PopOut**: floats the video of any page in a small window that stays on top of other programs, so you keep watching while you work or play.

Windows only (64-bit), with Chrome, Edge or Brave.

## Install

1. Download **Toolbelt-…-installer.zip** from the [latest release](https://github.com/HerbertJulio/toolbelt/releases/latest).
2. Right-click the .zip and choose **Extract All**.
3. Open **INSTALL.cmd** in the extracted folder and follow the guide that opens in your browser.

After that, updates arrive on their own. Usage details: [package/README.md](package/README.md).

## Develop

How to add a new app to Toolbelt and publish a version: [dev/README.md](dev/README.md).
Contributing an app through a pull request (and the automated security check it must
pass): [CONTRIBUTING.md](CONTRIBUTING.md).

The `package/tools` folder (yt-dlp, FFmpeg, Deno and portable Python) is not in the repository. Without it, `INSTALL.cmd` downloads each tool and checks its published SHA-256.
