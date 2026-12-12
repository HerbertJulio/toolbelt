# Toolbelt for Chrome · 6.1

Toolbelt is an extension that holds several apps. Click the Toolbelt icon in the Chrome toolbar to see the app grid, like Google's app launcher. You turn each app on or off in **Manage apps**, without installing another extension.

The first app is **ClipSaver**: it downloads videos from YouTube, LinkedIn, TikTok, Instagram, Facebook and any site yt-dlp supports. A green **Download** button appears next to each video. Once the source is ready, the button shows the best quality, for example **Download 1080p**. One click opens the options: format, quality, trim and subtitles.

## What's new in 6.1

- **Portuguese or English**: **Manage apps → Language** switches every app between English and Portuguese, right away. **Automatic** follows Chrome's language. ClipSaver's **Settings** tab has the same option.
- **Update interval**: **Manage apps → Updates → Check for updates** sets how often Toolbelt looks for a new version: every hour, every 3, 6 or 12 hours, or once a day.

## What's new in 6.0

- **English everywhere**, and new names: the hub is now **Toolbelt** and the video app is **ClipSaver**.
- **App grid**: the extension icon opens Toolbelt. Click an app to open it. Inside an app, the four-squares button at the top goes back to the grid.
- **Turn apps on and off**: in **Manage apps**, each app's switch turns all of it on or off: page buttons, Chrome menu items, shortcuts and notifications. It takes effect right away, without reloading pages.
- **Automatic updates**: Toolbelt checks for a new version when Chrome starts and every 3 hours. The new version is downloaded, verified and installed with no action from you.
- **Open the last app directly**: an option in **Manage apps**. When it is on, the icon opens the last app you used.
- **Right-click belongs to the site again**: on YouTube, **Open in new tab** and the other menu items work normally. ClipSaver's options open only from the **Download** button.

## Install

1. Extract the **.zip**: right-click it and choose **Extract All**.
2. In the extracted folder, open **INSTALL.cmd**. If Windows asks whether to run it, click **Run**. If **Windows protected your PC** appears, click **More info** and then **Run anyway**.
3. The package already has everything: the extension, portable Python, yt-dlp, FFmpeg and Deno. The installer needs no setup and takes a few seconds.
4. At the end, it opens a guide with pictures in Chrome for the last step: turn on **Developer mode**, click **Load unpacked** and choose the folder. Chrome does not let any program do this step by itself. The guide and the installer tell you when the extension shows up.
5. Pin Toolbelt to the Chrome toolbar: click the puzzle piece and then the pin.

To keep Windows from asking anything in step 2: before extracting, right-click the .zip, choose **Properties**, check **Unblock** and click **OK**.

Everything goes into **%LOCALAPPDATA%\Programs\Toolbelt**, the program folder. If an earlier version is already installed, the installer upgrades it in its current folder, so Chrome keeps the extension without loading it again. The install is for your user only and needs no administrator password. Afterwards, the .zip and the extracted folder can be deleted. The installer uses your default browser; Edge and Brave also work.

## Updates

**Coming from an earlier version** (4.x or 5.x): run **INSTALL.cmd** from this package once. The extension notices the new version and reloads itself within a minute, when you switch tabs in Chrome. Settings, history and your download folder are kept.

**After that, nothing to do.** Toolbelt checks for a new version when Chrome starts and every 3 hours (change it in **Manage apps → Updates**). When it finds one:

1. It downloads the new package and checks its digital signature and SHA-256 checksum. A modified package, or one from somewhere else, is refused.
2. It swaps the files in the program folder and keeps the previous version. If something fails midway, the previous version comes back.
3. It reloads the extension when you switch tabs. If a download is running, it waits for it to finish.

**Manage apps → Updates** shows the status, the release notes of the latest version, the **Check for updates now** button, the **Update automatically** switch and how often to check. With the switch off, Toolbelt does not check on its own: a new version only arrives when you click **Check for updates now**.

The yt-dlp in the program folder also updates itself every two days, and sooner when a site stops working.

## Uninstall

In **Settings > Apps > Installed apps**, find **Toolbelt** and click **Uninstall**. **UNINSTALL.cmd** in the program folder does the same. It removes the bridge from Windows and asks whether to delete the program folder. Downloaded videos stay where they are. Then remove the extension in **chrome://extensions**.

## Manage apps

Open Toolbelt and click **Manage apps** in the footer, or the settings icon at the top.

- **Apps**: each app's switch turns the app on or off. A turned-off app leaves the grid and stops acting on pages. It shows up again in the grid's **More apps** tile.
- **Updates**: see **Updates** above.
- **Language**: **English**, **Português** or **Automatic** (Chrome's language). It applies to every app right away.
- **Open the last app directly**: the icon skips the grid and opens the last app you used. The four-squares button inside the app always goes back to the grid.

## ClipSaver: download from the page

| Site | Where the button is |
| --- | --- |
| YouTube | In the action bar below the video, as **Download 1080p**. On Shorts, in the action column next to the video. In search results and on the home page, it appears when you hover a thumbnail. Live streams are left out. |
| LinkedIn | In the Like · Comment · Share bar of each post with a video. While that bar is off screen, the button appears in the video's corner. Also works on posts opened from a link. |
| TikTok | In the action column (like, comment, share) of the video that is playing. |
| Instagram and Facebook | In a free corner of the post's video. Private videos require being signed in; see **Chrome sign-in** below. |
| Other sites | In a free corner of the player that has no site buttons. In overlays (lightboxes), the button stays clear of the close X and the Back button. |

Right-clicking never opens ClipSaver: the site's menu and Chrome's menu work normally. If a video has no room for the button, use the app popup or the side panel. Chrome's context menu has two ClipSaver items:

- **Download this video with ClipSaver**, on a video;
- **Download video from this link with ClipSaver**, on a link.

### The options menu

- **Format**: MP4 with audio, MP3 or MP4 without audio, depending on the available tracks.
- **Quality**: pick the resolution. Check the option to use the format and resolution as default to repeat the choice on the next videos.
- **Trim**: type the times, for example **0:12.500** and **0:27**. Leave the start empty to begin at zero and the end empty to go to the end. FFmpeg trims the file after downloading.
- **Subtitles**: when the video has them, check to save an **.srt** file alongside.
- **Copy link**: copies the video link with the chosen format and trim. Anyone using ClipSaver opens the link and finds the same selection.
- In carousels, pick the item in the selector.

With **Download right away in the default format** selected in **Settings**, one click on the button downloads directly in the default format. In that mode, **Shift + click** opens the options menu.

## Keyboard shortcuts

| Shortcut | What it does |
| --- | --- |
| **Alt + Shift + S** | Opens Toolbelt (or the last app, with **Open the last app directly** on). |
| **Alt + Shift + D** | ClipSaver: downloads the video in focus with the default format. |
| **Alt + Shift + O** | ClipSaver: opens the download options for the video in focus. |

To change the shortcuts, use **Settings → Keyboard shortcuts → Change shortcuts in Chrome** in the ClipSaver side panel, or open **chrome://extensions/shortcuts**.

## ClipSaver: the app popup

Open Toolbelt and click **ClipSaver**:

- **On this page** lists the videos found, with the one visible on screen first. **Download** uses the default format. **⋯** opens the full options for the video.
- **Video link** downloads any address yt-dlp accepts, even without opening the page.
- **Download button format** sets the default (Video, MP3 or No audio) and the maximum quality.
- **Downloads** shows progress, speed and time left. You can also cancel and open finished files.
- The footer has **Bulk**, **Playlist** and **Pause site**.

During a download, a progress ring spins around the icon in the Chrome toolbar. Otherwise, the number on the icon shows how many videos on the tab are ready to download.

## ClipSaver: side panel

The panel button in the ClipSaver popup opens Chrome's side panel, with four tabs.

- **Videos**: every video on the tab, with a four-second preview, search and filters by status, site, resolution, orientation, duration, audio, FPS, size, subtitles and format. **Download all** uses the filtered result. Opening a video shows the full options, **Save thumbnail** (a .jpg named after the video) and **Copy link with these options**.
- **Playlist**: recognizes the tab's address when it contains **list=**, or takes a YouTube playlist link. Load the videos, filter, select and download. Optional numbering keeps the original order in the file names.
- **Downloads**: queue, progress and history. Each item has **Open**, **Show in folder**, **Retry** and **Remove from list**. **Clear finished** only clears the list; the files stay on disk.
- **Settings**: everything saves as soon as you change it.
  - **Default download**: default format and quality, subtitles, and what happens when the button is clicked.
  - **Button visibility**: icon that expands on hover, always with the **Download** label, only while hovering the video, or off.
  - **Account and notifications**: Chrome sign-in and the download-finished notification.
  - **Download folder**: **Choose folder…** opens the Windows picker. **Use Downloads\Videos** goes back to the default.
  - **Button appearance**: size from 24 to 44 px, opacity from 40% to 100% and position (automatic or a fixed corner). Applies to all sites or only the current one.
  - **Sites**: pause or resume ClipSaver on a domain.
  - **Keyboard shortcuts** and **Tools installed on Windows**: versions and paths of yt-dlp, FFmpeg and the bridge.

## Chrome sign-in and cookies.txt

With **Use your Chrome sign-in** on in **Settings**, ClipSaver sends the site's cookies **only for the requested video** and **only to the local bridge** on your computer. This applies to Instagram, Facebook, TikTok, X, Threads, Vimeo and Reddit. The bridge uses a temporary copy and deletes it when done. Nothing leaves the computer other than the normal request to the video's site. Turn the option off if you prefer not to use it.

A **cookies.txt** file (Netscape format) in the program folder is still accepted for other sites.

## Destination and tools

The default folder is **%USERPROFILE%\Downloads\Videos**. The choice made in **Settings → Download folder** is saved in **download-folder.txt** in the program folder. You can also edit that file by hand: write the full path on one line. The file name includes the title and the mode, plus the resolution and trim when there are any.

The installer puts yt-dlp, FFmpeg, Deno and Python in the **tools** folder inside the program folder. These copies take precedence over the ones on PATH. Deno is the JavaScript engine YouTube requires to unlock every quality. **Settings → Tools installed on Windows** shows the versions and paths in use. The packaged yt-dlp updates itself from the internet right after install and every two days after that.

Calls, camera, screen sharing, live streams and DRM-protected videos are not downloaded. Availability depends on your account's access, the source the site delivers and the yt-dlp version.

## Something did not work on a site

Sites change their layout often. If the button does not appear or a download fails on a page:

1. Leave the page open, with the video on screen.
2. Open ClipSaver from Toolbelt and click **Something not working on this page? Create a diagnostic report**.
3. The file goes to the **diagnostics** folder inside the program folder. Use it to adjust the extension to that site.

The diagnostic report saves the page structure around the videos: button names, links and attributes. It saves no passwords or cookies and never leaves the computer. The folder keeps only the 15 most recent files.

If the install fails, the details are in **install.log** in the program folder. If an automatic update fails, the message appears in **Manage apps → Updates**, and the previous version keeps working.

## For maintainers

How to add an app to Toolbelt and publish a version that reaches everyone on its own: see **dev/README.md** in the source repository.

The full package is larger than 25 MB and contains programs, so Gmail does not accept it; share it through WhatsApp, Telegram or Google Drive, or send the GitHub release link.

[yt-dlp documentation](https://github.com/yt-dlp/yt-dlp) · [FFmpeg](https://ffmpeg.org/ffmpeg.html)
