# Toolbelt for Chrome · 6.6

Toolbelt is an extension that holds several apps. Click the Toolbelt icon in the Chrome toolbar to see the app grid, like Google's app launcher. You turn each app on or off in **Manage apps**, without installing another extension.

The apps:

- **ClipSaver** downloads videos from YouTube, LinkedIn, TikTok, Instagram, Facebook and any site yt-dlp supports. A green **Download** button appears next to each video. Once the source is ready, the button shows the best quality, for example **Download 1080p**. One click opens the options: format, quality, trim and subtitles.
- **PriceTrail** keeps the price history of the products you open and tells you whether today's price is good.
- **Briefing** collects news on the topics you choose.
- **ShopCheck** looks for warning signs on store pages.
- **Renewals** lists your subscriptions and free trials.
- **SiteClock** shows the time you spend on each site.
- **PopOut** floats the video of the page in a small window that stays on top of other programs.
- **CleanLink** copies links without trackers.
- **SiteNotes** keeps a sticky note for each site.
- **FullShot** captures a whole page as an image or a PDF.
- **Gist** summarizes any page without AI and remembers the pages you read, if you want.

## What's new in 6.6

- **Follow a YouTube channel**: on a channel page, or on one of its videos, the ClipSaver popup shows **Follow channel**. Every 6 hours ClipSaver checks the channel and downloads the new videos on its own, into a folder named after the channel. Videos that were already there when you followed it are not downloaded.
- **Cover, title and chapters inside the file**: MP3, M4A, FLAC and MP4 files now carry the video's thumbnail as their cover, plus the title, channel, date and chapters. On by default; turn it off in **Settings**.
- **More audio formats**: M4A, Opus and FLAC besides MP3 (**Settings → Audio format**). M4A and Opus keep the site's own track when possible, without converting.
- **Skip sponsor segments**: optionally cuts paid promotions and "subscribe" reminders from YouTube videos, using the public SponsorBlock list. Off by default.
- **Test versions (beta)**: in **Manage apps → Updates**, receive new versions before everyone else.

## What's new in 6.5

- **Whole playlist in one click**: on a YouTube playlist, the ClipSaver popup shows **Download whole playlist**. Every video goes into its own folder named after the playlist, numbered in order. Click again later and only the new videos are downloaded. Pasting a playlist link in **Video link** does the same.
- **Problem report**: Toolbelt keeps a list of the errors it meets, only on this computer. **Manage apps → Help** saves or copies a report to send, or opens a GitHub issue. No passwords, cookies or page content; addresses keep only the site and path.
- **Update notices**: when a new version exists, the popup says so, with an **Install now** button, also with automatic updates off. After an update, it shows what changed.
- **Streaming services with DRM** (Netflix, Prime Video, Disney+, Max, Globoplay, Spotify and others): ClipSaver pauses itself and explains why. Their videos are encrypted and cannot be downloaded.
- **Installer**: running INSTALL.cmd again updates the folder Chrome actually loads, so you no longer need to remove and load the extension again.

## What's new in 6.4

Four new apps. Each one has its own section below.

- **CleanLink**: copies links without trackers (utm, fbclid, gclid and others), opens redirect links and shortens store links. Right-click any link or page, or use the app. Starts turned off.
- **SiteNotes**: a sticky note for each site, or for one page, that shows up again when you come back. Starts turned off.
- **FullShot**: captures a whole page, not just the visible part, and saves it as PNG or PDF, or copies it.
- **Gist**: a quick summary of any page, without AI, and an optional memory of the pages you read, searchable later. Starts turned off; the memory has its own switch, also off.
- **Easier install**: one download link (`Toolbelt-Setup.zip`), INSTALL.cmd works straight from the zip, and the installer and its guide speak Portuguese when Windows and Chrome do.

## What's new in 6.3

- **PopOut** (new app): floats the video of the page in a window that stays on top of other programs, even games. Click PopOut in Toolbelt, press **Alt+Shift+F**, or right-click the video.
- **PriceTrail**: shows the same product in other stores (KaBuM, Amazon, Pichau, Terabyte, Magazine Luiza, Americanas, Carrefour, Fast Shop) and similar products at a similar price, and fills in older prices from the Internet Archive on the first visit.
- **For contributors**: a guide to add apps through pull requests (CONTRIBUTING.md) and an automatic security check on every pull request.

## What's new in 6.2

Five new apps. Each one has its own section below.

- **PriceTrail**: price history on product pages, a fair-price verdict, a warning when a "was" price never existed, and an alert when a followed product gets cheaper.
- **Briefing**: news on your topics from the main outlets, with a daily summary.
- **ShopCheck**: checks a store before you buy: how old the site is, the company's CNPJ at Receita Federal, and addresses that imitate big brands.
- **Renewals**: subscriptions and free trials in one list, the monthly total and a reminder before each charge.
- **SiteClock**: time per site, daily limits and focus sessions. It starts turned off; turn it on in **Manage apps**.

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

1. Open **Toolbelt-Setup.zip** and double-click **INSTALL.cmd**. It works straight from the .zip: the installer finds the .zip in Downloads, Desktop or Documents and extracts it by itself. If it asks you to extract first, right-click the .zip, choose **Extract All** and open **INSTALL.cmd** in the folder that appears.
2. If Windows asks whether to run it, click **Run**. If **Windows protected your PC** appears, click **More info** and then **Run anyway**.
3. The package already has everything: the extension, portable Python, yt-dlp, FFmpeg and Deno. The installer needs no setup and takes a few seconds.
4. At the end, it opens a guide with pictures in Chrome for the last step: turn on **Developer mode**, click **Load unpacked** and choose the folder. Chrome does not let any program do this step by itself. The guide and the installer tell you when the extension shows up.
5. Pin Toolbelt to the Chrome toolbar: click the puzzle piece and then the pin.

The installer speaks Portuguese when Windows is in Portuguese, and the guide when the browser is.

To keep Windows from asking anything in step 2: before opening it, right-click the .zip, choose **Properties**, check **Unblock** and click **OK**.

Everything goes into **%LOCALAPPDATA%\Programs\Toolbelt**, the program folder. If an earlier version is already installed, the installer upgrades it in its current folder, so Chrome keeps the extension without loading it again. The install is for your user only and needs no administrator password. Afterwards, the .zip and the extracted folder can be deleted. The installer uses your default browser; Edge and Brave also work.

## Updates

**Coming from an earlier version** (4.x or 5.x): run **INSTALL.cmd** from this package once. The extension notices the new version and reloads itself within a minute, when you switch tabs in Chrome. Settings, history and your download folder are kept.

**After that, nothing to do.** Toolbelt checks for a new version when Chrome starts and every 3 hours (change it in **Manage apps → Updates**). When it finds one:

1. It downloads the new package and checks its digital signature and SHA-256 checksum. A modified package, or one from somewhere else, is refused.
2. It swaps the files in the program folder and keeps the previous version. If something fails midway, the previous version comes back.
3. It reloads the extension when you switch tabs. If a download is running, it waits for it to finish.

**Manage apps → Updates** shows the status, the release notes of the latest version, the **Check for updates now** button, the **Update automatically** switch and how often to check. With the switch off, Toolbelt still checks, but does not install: the popup and a notification say a new version exists, with an **Install now** button.

After an update, the popup shows the new version and what changed. If updates keep failing, the popup says so and links to the install steps.

**Test versions (beta)** in **Manage apps → Updates** also brings versions published for testing, before everyone else gets them. They may still have problems. Turning it off keeps the version you have until a newer stable one comes out.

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
| **Alt + Shift + F** | PopOut: floats the video on the page. Press it again to close the floating video. |

To change the shortcuts, use **Settings → Keyboard shortcuts → Change shortcuts in Chrome** in the ClipSaver side panel, or open **chrome://extensions/shortcuts**.

## ClipSaver: the app popup

Open Toolbelt and click **ClipSaver**:

- **Playlist** appears on a YouTube playlist (an address with **list=**). **Download whole playlist** queues every video in the default format, in a folder named after the playlist, numbered in order. Videos already downloaded, private or removed are skipped. **Stop** cancels the rest. **Choose videos** opens the side panel.
- **Channel** appears on a YouTube channel page and on its videos. **Follow channel** checks the channel every 6 hours and downloads each new video in the default format, into a folder named after the channel. Only videos published after you follow it are downloaded, at most 10 per check. **Followed channels** opens the list in the side panel, where **Check for new videos now** and **Stop following** are.
- **On this page** lists the videos found, with the one visible on screen first. **Download** uses the default format. **⋯** opens the full options for the video.
- **Video link** downloads any address yt-dlp accepts, even without opening the page.
- **Download button format** sets the default (Video, MP3 or No audio) and the maximum quality.
- **Downloads** shows progress, speed and time left. You can also cancel and open finished files.
- The footer has **Bulk**, **Playlist** and **Pause site**.

During a download, a progress ring spins around the icon in the Chrome toolbar. Otherwise, the number on the icon shows how many videos on the tab are ready to download.

## ClipSaver: side panel

The panel button in the ClipSaver popup opens Chrome's side panel, with four tabs.

- **Videos**: every video on the tab, with a four-second preview, search and filters by status, site, resolution, orientation, duration, audio, FPS, size, subtitles and format. **Download all** uses the filtered result. Opening a video shows the full options, **Save thumbnail** (a .jpg named after the video) and **Copy link with these options**.
- **Playlist**: recognizes the tab's address when it contains **list=**, or takes a YouTube playlist link. Load the videos, filter, select and download. Optional numbering keeps the original order in the file names. **Download entire playlist** reads every page of the list and downloads it into its own folder, like the popup button.
- **Downloads**: queue, progress and history. Each item has **Open**, **Show in folder**, **Retry** and **Remove from list**. **Clear finished** only clears the list; the files stay on disk.
- **Settings**: everything saves as soon as you change it.
  - **Default download**: default format and quality, the audio format (MP3, M4A, Opus or FLAC), subtitles, the cover, title and chapters inside the file, and cutting sponsor segments on YouTube (SponsorBlock). The SponsorBlock option sends the SponsorBlock service only the first characters of a hash of the video's ID, never your account or Chrome sign-in, and is not applied to clips.
  - **Followed channels**: the channels ClipSaver checks for new videos, when each was last checked, **Check for new videos now** and **Stop following**.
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

Calls, camera, screen sharing, live streams and DRM-protected videos are not downloaded. On streaming services with DRM (Netflix, Prime Video, Disney+, Max, Globoplay, Apple TV, Spotify and others) ClipSaver pauses itself: their videos are encrypted and no tool may unlock them. Availability depends on your account's access, the source the site delivers and the yt-dlp version.

## Something did not work on a site

Sites change their layout often. If the button does not appear or a download fails on a page:

1. Leave the page open, with the video on screen.
2. Open ClipSaver from Toolbelt and click **Something not working on this page? Create a diagnostic report**.
3. The file goes to the **diagnostics** folder inside the program folder. Use it to adjust the extension to that site.

The diagnostic report saves the page structure around the videos: button names, links and attributes. It saves no passwords or cookies and never leaves the computer. The folder keeps only the 15 most recent files.

For errors in the extension itself, open **Manage apps → Help** and click **Save problem report** (or **Copy report**, or **Report on GitHub**). The report lists the Toolbelt version, the apps turned on, the update status, the bridge tools and the recent errors. It holds no passwords, cookies or page content, and addresses keep only the site and path. **Clear list** empties it.

If the install fails, the details are in **install.log** in the program folder. If an automatic update fails, the message appears in **Manage apps → Updates**, and the previous version keeps working.

## PriceTrail: price history

Open a product page in a store and PriceTrail records its price. A small price pill appears at the bottom right of the page; click it to see the chart, the lowest, average and highest prices, and a verdict:

- **Good price**: at or near the lowest price recorded.
- **High price**: at least 10% above the average.
- **Normal price**: in between.
- **Tracking**: fewer than 3 prices or less than 2 days of history, so no verdict yet.

The history contains prices PriceTrail saw on this computer, when you opened the page or when it checked a followed product. The card says since when.

**Older prices**: when a product has little history, PriceTrail reads the price on copies of the same page saved by the Internet Archive (web.archive.org): copies from the last 12 months, at most one per week and 24 in all, one request at a time, once per product. They show as hollow dots on the chart, and the card says how many came from the archive and from which dates. Many pages have no copies; then nothing changes.

**Other stores**: when you open a product page, PriceTrail searches KaBuM!, Amazon, Pichau, Terabyte, Magazine Luiza, Americanas, Carrefour and Fast Shop, using only each store's own public search. The card lists **the same product** (same EAN, or same brand and part number) cheapest first, with the difference to the current price, and a few **similar products** within 20% of the price, labelled as similar. Prices are what each store's search shows, the Pix price when there is one. Each store is searched at most once per product every 6 hours, and a store that refuses or shows a captcha is skipped for 24 hours. Magazine Luiza only answers after you open its site once, so that one search carries your Magazine Luiza cookies. Mercado Livre and Casas Bahia are not searched: they answer automatic searches with a verification page or without prices. The settings turn either feature off or pick the stores.

Turn on **Notify me when the price drops** to have PriceTrail check the product's page in the background and notify you when the price drops. **Only below** sets a target price. The popup lists followed and recent products, and its settings set how often followed products are checked.

**Discount looks inflated**: when the page shows a "was" price that never appeared in at least 14 days of history, or a "discount" that only brings back the price from before a recent rise, the card says so, with the dates.

Mercado Livre blocks automatic checks. Its prices update when you open the product page.

## Briefing: news on your topics

Add topics in the **Topics** tab (for example "inteligência artificial" or "Palmeiras"), or pick a suggested one. Briefing searches Google News for stories from the last 7 days and, by default, keeps only stories from major outlets. Turn **Major outlets only** off for a topic to see every source.

The **News** tab shows the stories, newest first, with chips to filter by topic. Unread stories have a dot. The **Daily summary** notification, at the time you choose, lists the new stories; click it to read them.

The language of the news follows Toolbelt's language (Brazilian or US edition). Story links go through Google News before the outlet's site opens.

## ShopCheck: before you buy

On store pages, ShopCheck checks for warning signs. A pill appears at the top right only when it finds one; click it to see each sign and its source.

- **Site age**: the domain's creation date from the public registry (Registro.br for .br, the registry of each domain otherwise). Created less than 90 days ago: **Warning signs**. Less than a year: **Be careful**.
- **CNPJ**: the company number in the page footer is validated and looked up at Receita Federal through BrasilAPI: company name, city, opening date and status. An invalid number or an inactive company is a warning sign; a company opened less than 6 months ago calls for care.
- **Look-alike address**: an address that uses a big brand's name but is not its official site.
- **No HTTPS** on a store page.

These are warning signs, not proof. Big, well-known stores are skipped. ShopCheck sends only the domain to its registry and the CNPJ to BrasilAPI. **Don't warn me on this site** silences a site; the popup shows the current site's result, recent stores and the settings.

## Renewals: subscriptions and free trials

Add each subscription with its price, cycle (weekly to yearly) and next charge date. For a free trial, add the end date and the price after it. Common services are suggested as you type; they only fill the category, you type the price.

- **Overview**: the total per month and per year, the charges of the next 30 days, spending by category, and notes such as a price that went up or two video services at the same time.
- **All**: every subscription, with edit, account page, cancel and delete. Cancelled ones stay in a separate list.
- **Reminders**: a notification some days before each charge and before a trial ends, at the hour you choose in **Settings**.
- **Settings**: export and import a JSON backup.

Everything stays in this browser. Renewals does not connect to banks and sends nothing anywhere. A trial that ends without being cancelled is treated as paid from then on.

## SiteClock: time per site

SiteClock starts turned off. Turn it on in **Manage apps**.

It counts time only while a page is on screen, the window is in front and you are using it, or a video is playing. It stores only site names and minutes, in this browser.

- **Today** and **Week**: total time and the sites you used most.
- **Limits**: a daily limit per site. When you reach it, a pause screen covers the site. You can close the tab, take 5 more minutes (twice a day) or ignore the limit for today.
- **Focus session**: 25, 50 or 90 minutes. During the session, the sites on your distracting list show the pause screen.
- **Settings**: sites never tracked, how many days to keep, and delete all data.

## PopOut: floating video

PopOut puts the video of the page you are on in Chrome's picture-in-picture window: a small window that stays on top of every other program, so you can keep watching while you work, browse or play. Drag a corner to resize it. The window's **Back to tab** button returns the video to the page.

Three ways to float the video, and the same three close it:

- **The app**: open Toolbelt, click **PopOut**, then **Float video** (or **Close floating video** when one is floating).
- **Alt + Shift + F**: float or close from the keyboard.
- **Right-click**: on the page or on a video, choose **Float video with PopOut**.

PopOut picks the video that is playing; when none is, the largest one on screen. It also finds players inside frames, such as Crunchyroll's or a YouTube or Vimeo player embedded in another site, and players that sites tuck away inside their own components. When you right-click a video, that video floats. If a site turns picture-in-picture off for its player, PopOut turns it back on for that video while it floats.

- Chrome does not let extensions act on its own pages, such as chrome:// pages and the Chrome Web Store. PopOut tells you when that is the case.
- A game in exclusive full screen draws over every window. Set the game to windowed or borderless mode to keep the video on top.
- Chrome floats one video at a time: floating a video from another tab replaces the first one.
- If **Alt + Shift + F** does nothing, another extension may have the same shortcut. Choose another one with **Change** in the PopOut app or in **chrome://extensions/shortcuts**.
- PopOut stores nothing and sends nothing anywhere.

## CleanLink: links without trackers

CleanLink removes the tracking codes that sites add to links (utm_source, fbclid, gclid, si and many others), opens redirect links from Google, Facebook, Instagram, YouTube, LinkedIn and Outlook, and shortens store links, for example an Amazon link to `amazon.com.br/dp/<code>`. Parameters a link needs, such as a YouTube video and its start time, stay.

- **The app**: shows the current page's clean link, what was removed, and a **Copy clean link** button. Paste any link in the box to clean it.
- **Right-click**: **Copy clean link with CleanLink** on a link, or **Copy clean page link with CleanLink** on the page.
- **Clean links when I copy them** (off by default): when you copy a text that is just one web address, it goes to the clipboard clean. Other text is never changed.
- Everything happens on your computer: CleanLink opens no link and sends nothing anywhere. Short links such as bit.ly stay as they are.

## SiteNotes: a note for each site

Write a note for a site and it shows up again, in the bottom-left corner, every time you come back. Choose **Whole site** or **Only this page**, and one of four colors.

- **On the page**: edit the note right there (it saves by itself), drag it anywhere (the place is remembered for that site), minimize it to a small tab, or close it for this visit.
- **Right-click**: **Add note to this site**; selected text goes into the note.
- **The app**: the note for the current site and, under **All notes**, every note with search, open and delete. **Export** saves a backup file; **Import** reads it back.
- Up to 5,000 characters per note and 500 notes. Notes stay on your computer and never show up or get saved in incognito windows.

## FullShot: whole-page capture

Open FullShot on the page and click **Capture whole page** (or **Capture visible part**). The page scrolls by itself while FullShot captures it, then goes back to where you were. The result opens in a new tab with **Save PNG**, **Save PDF** and **Copy image**.

- Bars that stay on screen, such as a site's header or a cookie notice, appear once, not on every screen.
- Very long pages are split into several images, up to 60,000 pixels.
- Chrome's own pages, the Web Store and PDF files cannot be captured; FullShot says so.
- Captures stay on your computer; FullShot keeps the last five and deletes them when you turn the app off.

## Gist: summary and reading memory

**Summary**: open Gist on any page and click **Summarize this page**. You get the main sentences of the text in their original order, the key terms, the outline (click a heading to go there), facts found on the page (dates and deadlines, prices, percentages, phone numbers, e-mails), the page type and reading time. Products, recipes and videos get their own card. **Copy summary** copies it as text. Gist picks sentences from the page and does not rewrite them; it works best on articles, documentation and Wikipedia.

**Memory** (off until you turn it on in the app): Gist remembers the pages you really read (about 20 seconds with scrolling, or 45 seconds) so you can search them later, in Portuguese or English, without accents if you like: "react tutorial", "receita bolo".

- Never remembered: incognito windows, banks and brokers, government sites, e-mail, messaging, health portals, personal files, login, cart, checkout and payment pages, search results, and pages with password or card fields.
- **Pause for 1 hour**, **Never remember this site**, delete one page or everything, and export.
- Everything stays on your computer, in Chrome's storage for the extension. Gist sends nothing anywhere.

## For maintainers

How to add an app to Toolbelt and publish a version that reaches everyone on its own: see **dev/README.md** in the source repository.

The full package is larger than 25 MB and contains programs, so Gmail does not accept it; share it through WhatsApp, Telegram or Google Drive, or send the GitHub release link.

[yt-dlp documentation](https://github.com/yt-dlp/yt-dlp) · [FFmpeg](https://ffmpeg.org/ffmpeg.html)
