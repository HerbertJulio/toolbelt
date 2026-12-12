# Toolbelt

A Chrome extension that holds several apps. Click its icon to see the app grid; turn each app on or off in **Manage apps**. New versions arrive on their own, signed.

The first app is **ClipSaver**: it downloads videos from YouTube, Instagram, TikTok, Facebook, LinkedIn and thousands of other sites, with a **Download** button next to each video.

Windows only (64-bit), with Chrome, Edge or Brave.

## Install

1. Download **Toolbelt-…-installer.zip** from the [latest release](https://github.com/HerbertJulio/toolbelt/releases/latest).
2. Right-click the .zip and choose **Extract All**.
3. Open **INSTALL.cmd** in the extracted folder and follow the guide that opens in your browser.

After that, updates arrive on their own. Usage details: [package/README.md](package/README.md).

## Develop

How to add a new app to Toolbelt and publish a version: [dev/README.md](dev/README.md).

The `package/tools` folder (yt-dlp, FFmpeg, Deno and portable Python) is not in the repository. Without it, `INSTALL.cmd` downloads each tool and checks its published SHA-256.
