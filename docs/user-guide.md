# Blog Automation Studio · User guide

The full reference for every page of the app. Start with the [README](../README.md) for installing and the first steps; inside the app, **Help / Setup**, the **Setup checklist** and the **Ask** button (help assistant) cover the same ground.

Contents: [The desktop app in detail](#the-desktop-app-in-detail) · [Windows notifications](#windows-notifications) · [Pausing work and quiet hours](#pausing-work-and-quiet-hours) · [Help assistant](#help-assistant-google-gemini-optional) · [Writers](#writers) · [Images](#images) · [WordPress health](#wordpress-health) · [Humanizer per website](#humanizer-per-website) · [The article page](#the-article-page) · [Review, notes and deleting](#review-notes-and-deleting) · [Editorial tools](#editorial-tools) · [Campaigns and workflow](#campaigns-and-workflow) · [Search Performance and Content Refresh](#search-performance-and-content-refresh) · [Update old posts to the latest](#update-old-posts-to-the-latest) · [Productivity, websites and recovery](#productivity-websites-and-recovery) · [Data folder](#data-folder)

## The desktop app in detail

The same tool as one Windows program: no command window, and nothing else to install (no Node.js, no npm). The npm copy ([development.md](development.md)) keeps working. While `npm run start:all` runs on the same data folder, the app's window just shows it.

- **Install:** download **Blog-Automation-Studio-Setup-….exe** from the repository's *Releases* page (the newest release). Every run of GitHub Actions' “Desktop app (Windows installer)” also has it under *Artifacts*. Run it: the installer asks where to install (it suggests `…\AppData\Local\Programs\Blog Automation Studio`; an app that is already installed is updated where it is), installs for your Windows user only (no administrator), adds a desktop and a Start-menu shortcut, and starts the app on its last page. The installer is not code-signed, so Windows SmartScreen may say “unknown publisher”: *More info* → *Run anyway*.
- **First start:** the app asks for the **data folder**.
  - **Choose my data folder…** uses the one `npm run start:all` uses (for example `F:\claude\Automation-2\data`), with the same websites, articles, settings and Automation Chrome profile.
  - **Start with a new data folder** creates an empty one in the app's own folder.
  - A `.env` next to that data folder (e.g. with `SERPER_API_KEY`) is read too.
- **Daily use:** the tab bar at the top has **Dashboard**, **ChatGPT** and **Search Console** (and **Chrome**, the Automation Chrome page). The server and the worker run hidden, on the app's own built-in Node.js.
  - The bar has the tool's own look (the same greys, buttons and Segoe UI font as the dashboard) and follows the dashboard's light/dark switch.
  - On the right, two small status chips say what ChatGPT and Search Console are doing (a green, amber or red dot; hover for the whole text), then the app's version.
  - While the app starts, a card shows the three steps (data, dashboard, worker) and what each one is doing.
- **Like other Windows programs:**
  - **Ctrl+1 / Ctrl+2 / Ctrl+3** switch to Dashboard, ChatGPT and Search Console; **Ctrl+K** in the dashboard opens the search with quick actions (New article, Add a website, New bulk campaign …).
  - Right-click gives Cut, Copy, Paste and a link's address; **Ctrl+R** or **F5** reloads the page shown, **Ctrl+= / Ctrl+- / Ctrl+0** zoom it.
  - The window opens where it was, at the same size (maximized if it was).
  - Press **Alt** for the menus: *File* (tabs, Settings, the data folder, Quit), *Edit*, *View* (reload, zoom, full screen), *Help* (Check for updates, What's new, Keyboard shortcuts, User guide, Troubleshooting with the log and **Copy details for a report**, About).
  - If the dashboard stops answering for a moment (it restarts by itself after a crash), its tab shows **Reconnecting to the dashboard…** and comes back to the same page.
  - After an update, a notification offers what is new in that version.
  - Inside the app, the dashboard's texts name the app and its tabs (no `npm run …` commands), and **Help / Setup** describes the app.
- **ChatGPT inside the app (3.2.0):**
  - Open the **ChatGPT** tab once and sign in to ChatGPT with your **email and password**. The sign-in stays in the app, apart from Chrome; “Continue with Google” does not work there, because Google refuses sign-ins in a browser built into an app.
  - The prompts then run in that tab, with the same ChatGPT scripts as the extension, and the dashboard tab keeps working meanwhile. The dot and the text at the top say whether ChatGPT is ready, needs your sign-in or a check, or is working.
  - **Several prompts at once** (as in Chrome):
    - When more prompts wait, the app opens more ChatGPT tabs, up to **Settings → ChatGPT tabs** (1–5, default 3) and the article slots of High-Throughput mode. It opens one at a time, and only while ChatGPT is signed in without a check.
    - Each tab runs its own prompt. All share your one sign-in.
    - Each open ChatGPT page has its own tab at the top, as in Chrome: **ChatGPT 1**, **ChatGPT 2** … (just **ChatGPT** when one is open), with a pulsing dot while it works on a prompt. One is shown at a time; the others keep working underneath. With **Settings → ChatGPT tabs** at 1 there is only one.
    - An extra tab with nothing to do closes after 5 minutes; one closes at once when you lower the setting.
    - The top line says e.g. “working on 2 prompts at once (3 tabs)”.
  - A sign-in page or a human check is never automated: the app shows the ChatGPT tab and a notification, and the job waits for you as in Chrome. Links in answers open in your default browser.
  - While the app's ChatGPT is connected, Automation Chrome's extension (3.4.6) opens no ChatGPT tab and takes no prompt (badge “APP”).
  - **Switching back:** if ChatGPT does not work in the app, untick **File → Run ChatGPT prompts in this app**, and Automation Chrome takes the prompts again.
  - While `npm run start:all` runs and the window only shows it, the prompts stay with Automation Chrome.
- **Search Console in the app (indexing requests):**
  - The **Search Console** tab at the top opens Google Search Console inside the app, with its own storage, apart from ChatGPT. Sign in to Google there yourself, once.
  - The app then makes the **Request indexing** requests in that tab, with the same Search Console script as the extension: it opens the property's URL inspection, asks Google to index the article, saves the proof (the page as it stood) and reports Google's answer, as Automation Chrome did. Automation Chrome is then not opened for indexing at all (its extension answers “Search Console runs in the desktop app”).
  - A Google sign-in page or a Google check is never handled by the app: the request stops with “sign in to Google in the Search Console tab” (or waits for you to finish the check there), the app shows the tab and a notification, and the chip at the top turns amber.
  - The app never reads your Google password. The tab stays on Google's pages; other links open in your default browser. It keeps the app's own user agent and is never disguised as Chrome.
  - While `npm run start:all` runs and the window only shows it, the requests stay with Automation Chrome.
- **A stuck ChatGPT tab is freed by itself:** when a ChatGPT tab shows no progress for 3 minutes (no answer text, no picture, no step) and no sign-in or check is waiting for you, the app reloads it once. If it is still stuck 3 minutes later, the tab is freed and reloaded for the next prompt: a prompt that was not sent yet goes back to the queue and runs again by itself; one that may have been sent is held as “uncertain” for you to check (Retry), so it is never sent twice. A tab that stops responding is reloaded after 1 minute.
- **A Send that does not go through** (from ChatGPT scripts 3.5.10): when ChatGPT leaves the prompt in its box after Send, Send is pressed once more, then the page is reloaded and the prompt typed again — it was not sent, so it is never sent twice. When the box emptied but no message shows within a minute, the page is reloaded and the conversation checked: if the prompt is there, its answer is used; if not, the article stops for review saying “the prompt is not in this conversation either” — then **Retry** sends it once more.
- **Google and Search Console in Automation Chrome** (Google refuses sign-ins in a browser built into an app, and the app is never disguised as Chrome). Sign in to Google there once: **Google (Chrome)** at the top opens the Automation Chrome page, whose indexing panel has *Sign in to Google in Automation Chrome*. When an indexing request is due, the worker opens Chrome by itself as a **Search Console window** (Chrome's own app window: no tabs or address bar), and closes it again 2 minutes after the requests.
- **No port to manage:** the dashboard starts on the first free port from 3000 to 3010, and the extension (3.4.3) finds it there by itself. When the tool already runs on the same data folder (e.g. `npm run start:all`), the window shows that one instead of starting a second copy. If the app is closed in any way, even by a crash, its server and worker stop too.
- **Closing the window** keeps the app in the tray (by the clock), so the workflow keeps running; the ChatGPT tab keeps working too. The tray menu has:
  - *Open*, *ChatGPT*, *Automation Chrome (Google, Search Console)*;
  - *Open the data folder*, *Open the log*;
  - *Start with Windows*;
  - *Keep running when the window is closed*;
  - *Use another data folder…*;
  - **Quit**, which stops the worker safely, then the server.
- **The work at a glance (tray and taskbar):**
  - The tray icon shows the state: grey at rest, blue while articles are written, amber when something needs you (a review, an approval, a sign-in or a check), and a pause sign while new work is paused. Hovering it says e.g. “2 articles running · 1 needs you”.
  - The taskbar button shows the running articles' progress as a bar (yellow while paused), an amber badge when something needs you, and flashes once when that starts while the window is in the background.
  - The tray menu and the *File* menu start with that line and **Pause new work** / **Resume work**. The tab bar shows a chip while work is paused or waits for you.
- **Updating the app:**
  - The installed app looks for a newer version on this repository's GitHub **Releases** 30 seconds after it starts and then every 6 hours (also *Check for updates* in the App and tray menus). A newer one downloads in the background; the bar at the top shows “Downloading 3.3.N · 40%”, then a **Restart to update** button and a Windows notification.
  - **Restart to update** shows an **Updating** window at once and stops the work safely first (prompts back to the queue, the worker stopped). The installer's window then shows its progress: it asks nothing on an update (same folder, same install mode, no last page) and opens the new version by itself. If the installer cannot start, the window says why and the app opens again as it was. Your data folder is never touched; uninstalling never deletes it either.
  - Each build of the Windows workflow gets its own version (3.3.*run number*). Every build of `main` that passes its checks (tests, installer installed and started once) is published as a **GitHub release** `v3.3.N` with the installer, so the installed app finds it by itself. A new install: download **Blog-Automation-Studio-Setup-3.3.N.exe** from the repository's *Releases* page.
  - The app updates from version 3.3.N on; an older install (3.2.0) is updated once by running the new installer.
  - **Settings → App updates** inside the app shows the installed version and what the updater is doing (looking, downloading with its percentage, ready), with **Check for updates** and **Restart to update**. The git updater of the npm copy is not shown in the app.
  - **When the PC sleeps or the internet drops during a check** (owner report: “Could not look for updates · net::ERR_NETWORK_IO_SUSPENDED”): nothing is wrong with the update. Windows stops every connection when the PC goes to sleep, and the check was cut off. The card now says so in plain words (**Update check paused while the PC slept**, or **No connection for the update check**) with the time of the next try. The app looks again by itself after 1, 2, 5, 15, 30 and then every 60 minutes until it works, and 20 seconds after the PC wakes up. **Check for updates** looks at once. The technical code is shown small under **Details**. Only a real error from GitHub (for example a missing release) says **Could not look for updates**, and the app then tries again after an hour.
- **Any install folder works**, also `C:\Program Files`: the app never writes into its own folder. Its caches (the database tool's) go to the data folder's `cache` folder, and when every database change is already applied the database tool does not even start.
- **Light and quick:**
  - **Installer:** it carries only what runs: Next.js's own standalone server with just the files it needs, and no source maps, type declarations, TypeScript sources, read-me, test or example files of the packages. That is about 6,500 files instead of 18,000, so installing and updating take far less time. Windows' virus scan checks each new file, so the first install of an unsigned app can still take a minute or two.
  - **Start:** the worker and the start-up steps are compiled in advance, so nothing is compiled at start. The worker is ready in about 0.65 s instead of 1–1.5 s and uses about 150 MB instead of 185–235 MB.
  - **Smaller memory use:** the dashboard server and the worker run with a smaller memory nursery. The dashboard server measured 252 → 223 MB at rest and 319 → 259 MB after showing every page.
  - **Memory saver, every minute:**
    - Search Console's page is put away 10 minutes after it was last used; the Google sign-in stays.
    - The dashboard page is put away while the window has been in the tray for 10 minutes, and comes back at the same page when you open the window.
    - A ChatGPT tab that is not shown, has had nothing to do for 5 minutes and uses over 700 MB loads ChatGPT afresh.
    - The work itself (server, worker, prompts) never stops for it.
- **Backups and free space** (owner report 2026-12-28: after an update the app said “The data could not be prepared … database or disk is full”):
  - Before an update that changes your data, the app makes a full copy of it in `data\backups`.
  - **The newest 3 automatic backups are kept** (owner decision 2026-12-29). Older ones are removed at the next start; the app's log names each one removed. When the drive has no room for a new backup, the oldest of the 3 is removed first, but only if that makes enough room. Backups you make yourself (Logs / Diagnostics) are never removed by the app.
  - `data\backups\deleted-articles` (reports of deleted articles) and `data\backups\migrations` (what undoes an older update) are not backups: they are never listed, cleaned or deleted there.
  - **Recovery → Local backups** lists every backup with its date and size, the drive's free space and what the next backup needs. **Delete** removes a backup you choose (it asks first; your data itself is not touched).
  - A banner on every page warns when the drive is almost full: less than 1 GB free, or not enough for the next update's backup.
  - A backup that stopped half-way (the drive was full, or the app was closed) is removed at the next start, so it can't hold the drive's last free space.
  - When the drive has no room for a backup, updates that only add (new tables, columns or indexes, which change no existing data) still run, without one. Any other update stops with **Not enough free space on the drive.**: the window says how much is free and how much is needed, and **Open the backups folder** shows where to delete older backups (keep the newest one or two). Then start the app again; nothing was changed.
- **What is inside:** the built dashboard, the worker, the migrations and settings steps (run at every start, with a backup first), and only the packages those load. Electron 44.7.0 provides the window and, with its built-in Node.js 24.21, runs the tool; the whole test suite passes on that Node.js too. The window's texts are English only.

## The look: New UI or Legacy

The switch under the side menu — **New UI | Legacy** — changes the whole app's look at once, and it is also in **Settings → Look**. It is remembered.

- **New UI** draws the app like a macOS app: a light grey side menu with blue icons, a white page under a translucent title bar, rounded cards with a soft shadow, blue main buttons, striped tables, rounder fields with a blue focus ring, and thin scroll bars. The desktop app's tab bar (Dashboard, ChatGPT, Search Console) follows it. The window keeps Windows' own minimise, maximise and close buttons.
- **Legacy** is the look the app had until now, unchanged.
- Every page, button and setting stays in the same place in both, except the pages the New UI draws like the owner's mockup (below: Article Queue, Article History, Overview, Bulk Campaigns, a campaign, Keywords, Websites, a website, Website Control, Plugins, Writers, a writer, Workflow, Publishing Calendar, Search Performance, Content Refresh, Update to Latest, Editorial Tools, Logs, Logs / Diagnostics, Recovery Center); light and dark mode (the moon and sun button under the menu) work in both. The app starts in Legacy until you choose New UI.

### The Article Queue in the New UI

Owner request (2026-12-29, from the owner's mockup): in the New UI the Article Queue is laid out like a Mac app. Legacy keeps its list exactly as before.

- **Toolbar:** the title with live counts (“8 articles · 1 running · 3 need you”, and a red note if the worker is not running or an amber one while ChatGPT is slowed down), then **All | Running | Needs You | Drafts**, a search, the filter button and **+** (new single article).
  - **Needs You** lists everything waiting for you: titles or articles to approve, articles to review, a WordPress sign-in or a pause, and failed articles.
  - The filter button (the lines icon) holds the other states (Queued, Review / approval, Paused / sign-in, Failed, Cancelled), the website, the writer and the sort; a small blue number shows how many are set, and **Clear filters** removes them.
- **Four cards** (click one to show those articles):
  - **Running**: how many articles are being written, how many ChatGPT tabs are busy and how many are queued.
  - **Needs you**: how many wait for you, and the largest kinds (for example “1 approval · 1 review”).
  - **Drafts today**: WordPress drafts made since midnight, and their average time from start to draft.
  - **Indexed this week**: Workflow posts Google confirmed as indexed in the last 7 days, and the indexing requests still waiting (needs Search Console; without it the card says **Set up Search Console**).
  - The cards, the tab counts and the line under the title count exactly what the list shows: with a website chosen (from the side menu or the filter), that website only; with a writer or a search, only those. The ChatGPT tabs are shared by every website, so “ChatGPT tabs busy” is always for all of them.
  - The number next to **Article Queue** in the side menu is for all websites. When the chosen website has nothing in a tab but other websites do, the card says so (“3 on other websites”) and the empty list says **Nothing in “Needs You” on Pairmagazine** with a **Show all websites** button.
- **The list:** the article (title, and under it the keyword or where it came from, e.g. “Bulk campaign · line 9”), website, writer, the step it is on with how many of its steps are done (“Images 8 / 17”, “Draft #5616”, “Waiting for a slot”) and a bar, the status with a coloured dot (blue running, orange waiting for you, green done, red failed, grey queued or cancelled), and when it last changed.
  - Click an article to see it on the right; double-click (or press Enter) to open it. The arrow keys move up and down the list.
  - Tick articles for **Approve**, **Retry**, **Regenerate step…**, **Cancel** and **Delete**, as in Legacy.
- **The panel on the right** (for the chosen article): its photo, title, website · writer · language · country, words, SEO score / Rank Math score, photos (how many and where from), the time so far (or the time it took), **What to do** when it waits for you, and every step with its time — a tick and the time it took, a spinner and what it is doing now, or the usual time of a step still to come (from this computer's own finished articles; none until a step has run 3 times).
  - At the bottom: **Retry** (failed, cancelled or needs review), **Resume** (paused or sign-in), **Cancel** (still running) or **WordPress** (a draft), and **Open Article**.
  - On a narrow window the panel opens over the list when you click an article (close it with ✕).
- **The side menu (New UI)** also shows:
  - an orange number on **Article Queue** with the articles that need you (or a grey number with those not finished yet);
  - your websites with how many articles each has in the app — click one to see only its articles in the Article Queue (the first 6; the rest are on the Websites page);
  - **ChatGPT · Search Console · Worker** with a green, orange, red or grey dot; click a line to go where it is fixed.
- Everything refreshes by itself (the list every 3 seconds, the cards every 10, the side menu every 15) while the window is in front.

### Every page in the New UI

Owner request (2026-12-30): “har page ka ui set krde” (answered **Full mockup style**). The New UI draws every page like the Article Queue mockup, page by page; Legacy keeps every page exactly as it was. Done so far:

- **The top bar (every page):** the page's title in a slim bar under the title bar, with its buttons on the right; it stays in place while the page scrolls (on a narrow window it scrolls away so it does not cover the page).
  - Under the title, one line: the page's live counts where it has them (Overview: “11 articles · 1 running · 3 need you · 4 websites”), else what the page does. Click that line, or the ⓘ next to the title, to read the full description.
- **Overview:** four cards — **Running** (and how many are queued), **Needs you** (what kind), **Drafts** (of all articles) and **Websites** (how many are signed in); click one to open those articles or the Websites page.
  - **Recent work** as the Article Queue's list (status dot, a progress bar, when it changed); **System health** beside it (Worker, ChatGPT and WordPress with a green or orange dot; click one to go where it is fixed); your **Websites** below with their counts, sign-in and publishing permission.
  - **Finish setting up** stays at the top until the setup is done or you hide it.
- **Article History:** the same board as the Article Queue, for every article ever made:
  - **All | Drafts | Needs You | Failed**, with four cards (**All articles** and how many are not finished, **Drafts**, **Needs you**, **Failed** and how many were cancelled);
  - newest first, with a **Created** column (instead of Updated);
  - the filter button also has **Created from / to** (a calendar), and the download button next to it exports exactly the articles shown (all pages) as CSV;
  - the panel on the right shows the chosen article's steps, like in the queue; the list refreshes every 15 seconds.
  - Article History keeps its own filters, page and scroll position: a filter there never changes the Article Queue's, and the other way round.
- **Bulk Campaigns:** **All | Active | Needs You | Finished** and a search (name or website) in the bar; four cards (**Active**, with the articles running and queued; **Needs you**: articles to review, failed, or held by a sign-in or a limit; **Drafts**; **Finished**, and how many were cancelled); the campaigns as a list with each one's progress (“3 / 5” and a bar) and status dot.
  - Click a campaign to see it on the right: rows, articles, writer, when it was made, and its articles by state (drafts, being written, queued, waiting, to review, failed, cancelled), with **Open campaign**, **Pause** / **Resume** and **Export CSV**. Double-click (or Enter) opens it; on a narrow window a click opens it.
- **A campaign:** the bar shows the campaign's name, its website, writer, rows and state, and its buttons (**Pause** / **Resume**, **Cancel**, **Export CSV**, **Delete**); four cards (**Drafts**, **Running**, **Needs you** — lines waiting for your choice, articles to review or held by a sign-in — and **Failed**; click one to show those lines); the progress; the lines with the same tabs, ticks and buttons as before.
- **Keywords:** **All | Celebrity | Tigram**, a search, the filter button (language, check, website and whether it is used there), **Suggest** and **Add keywords** in the bar; four cards (**Keywords**; with a website chosen, **Not used there**, else **Suggest**; **Being checked**; **To set**).
  - The library as a list (keyword and its title, language, type, the check with a dot, the websites it is used on, when it was added). Tick keywords to set their language or type or to remove them, as before.
  - Click a keyword to see it on the right: its language, type, where it came from, when it was added, **Set it as** English / German and Celebrity / Tigram (one click; it then counts as confirmed), its related details, its secondary keywords and the websites it is used on, and **Remove from library**. On a narrow window it opens in a window.
  - **Add keywords** and **Suggest** open in a window with the same fields as before.
- **Single Article, Settings and Image Templates:** what stays in view while you scroll (the Generate summary, the Settings menu, the template preview) now stays just under the bar.
- **Websites:** **All | Signed in | Needs login | Paused** and a search in the bar, next to **Add website**; four cards (**Websites**, **Signed in**, **Drafts**, **Can publish**); your websites as a list (language, sign-in, articles, how many need you, publishing).
  - Click a website to see it on the right: its address, sign-in and when it was checked, language, time zone, categories, editor, publishing, drafts verified in the last 24 hours and its articles by state, with **Open website**, **Its articles** and **WordPress** (opens WordPress in your browser). Double-click (or Enter) opens the website's page; on a narrow window a click opens it.
- **A website's page:** the bar shows the website's address, sign-in, publishing, articles and when the session was checked; its sections (**Session**, **Health**, **Settings**, **Writer rules**, **Publishing**) are the bar's tabs, with **WordPress** beside them. The Session section starts with four cards: **Articles** (opens its articles in the Article Queue), **Drafts** (its drafts in Article History), **Needs you** and **Health** (opens the Health section).
- **Website Control:** **All | Needs attention | Paused** in the bar with **Copy settings** and **Check all sessions**; four cards (**Websites**, **Need attention**, **Queued or running**, **To review**); the websites as a list (health, session, priority, how many at once, in progress, publishing).
  - Click a website to see everything about it on the right (session, categories, editor, internal links, image template, workflow, Search Console, Rank Math, prompts and rules, its articles) and change it there: **Pause** / **Resume**, **Priority** and **Max in progress** with **Save**. On a narrow window it opens in a window.
- **Plugins:** the line under the title counts the installs; four cards (**Active**, **Not activated**, **Failed**, **Working**) take you to the install list. Installing works as before.
- **Writers:** **All | Your writers | Built-in**, **Import** and **Export all** in the bar next to **New writer**; four cards (**Built-in**, **Your writers**, **Not tested**, **Articles**); every writer in one list (what it writes about, status, last test, articles).
  - Click a writer to see it on the right: what it does, its steps, its last test, with **Open writer** and **Make a copy** for yours, **Use as a start** and **Edit prompts** for a built-in one. Double-click (or Enter) opens your writer's page. **Write a single article** is in the sidebar (Single Article).
- **A writer's page:** the bar shows its name, status, kind, articles, prompt version and when it was saved (and “not saved yet” while you change it), with the same buttons as before.
- **Workflow:** the line says the website, whether the workflow is on, drafts only or may publish, the next slot and the keywords waiting and failed; four cards: **Workflow** (On or Off and the next slot; click it to open the workflow's settings), **Waiting**, **Written** and **Failed** (click one to show only those keywords, click again for all); **Publishing permission** and **Publishing calendar** below them.
- **Publishing Calendar:** the bar has the two-week arrows with **Today**, the website, **Free slots** and refresh; the line says the two weeks, the slots reserved and free; four cards: **Coming up** (click: hide the free slots), **Free slots** (click: show them), **Done** (opens Article History) and **Failed** (opens that website's workflow showing the failed keywords).
- **Search Performance:** the website in the bar; the line says its Search Console property and whether the data is live or from imported reports; with data, four cards for the last 28 days (**Clicks**, **Impressions**, **CTR**, **Average position**, with the change against the 28 days before). The cards only show numbers; the 7, 28 and 90-day cards below stay.
- **Content Refresh:** **Needs attention | Applied | Dismissed | Resolved**, the website and **Evaluate now** in the bar; four cards by reason (**Dead links**, **Outdated year**, **Facts changed**, **Search traffic**; click one to show only those articles, click again for all); the list and the chosen article beside it as before.
- **Update to Latest:** the website and **Read posts** in the bar; the line says how many posts were read and how many are in progress, ready for your approval or updated; four cards (**Not updated yet**, **In progress**, **Ready for you**, **Updated**) do what the state buttons above the list do.
- **Editorial Tools:** the line says how many things wait for you; four cards: **Ready to compare** (humanizer runs), **Overlaps to review**, **Claims to decide** (contradicted or disputed) and **To refresh**, each opening its tool. **Humanizer**, **Plagiarism Evidence**, **Research Evidence** and **Duplicate Review** each have a line with their own counts.
- **An article's page:** the line under its title shows a status dot and its state, writer, website, language, progress and WordPress draft number, and it updates while the article runs.
- **Logs:** **All | Errors | Warnings | Info | Debug** in the bar (they keep your other filters); the line counts the last 24 hours; four cards (**Errors**, **Warnings**, **Entries**, **Categories**).
- **Logs / Diagnostics:** the line says whether the worker and the ChatGPT extension answer, the jobs queued or running and the recent errors; four cards (**Worker**, **ChatGPT extension** — opens Automation Chrome —, **Jobs**, **Recent errors** — opens the error log).
- **Recovery Center:** the line says what needs a look; four cards (**Open incidents**, **Slow articles**, **Expired leases**, **Backups**) jump to their list.
- **Productivity, Setup checklist and Prompt Manager:** a line with their numbers (verified drafts in the last hour and the week against the target; the steps done, following the checklist as it ticks itself off; the prompts and how many you changed).
- **Image Templates, Automation Chrome, Settings and Help:** the slim bar with what the page does under the title.
- Wide tables on Logs / Diagnostics and Recovery Center scroll inside their card on a narrow window (both looks).

### Speed and small animations

Owner request (2026-12-29): “app ko thora fast bana or little bits animations bhi add krde”.

- **A click answers at once (both looks):** the side menu marks the page you clicked straight away, and the page you were on stays until the new one is ready (nothing goes blank). When a page takes longer than a moment (for example while ChatGPT and the worker keep the PC busy), a thin blue line at the very top shows it is on its way; a quick page shows no line at all.
- **Measured:** with 2,000 articles, 22,750 steps and 10,000 queue jobs, every page and every list answers in under 0.1 s on the test computer, and in under 0.5 s on a computer 6 times slower. The app starts its dashboard in about 1.5 s after preparing the data (0.7 s).
- **Small animations (New UI only; Legacy stays as it was):**
  - a new page eases in; menus, windows and messages appear with a short fade;
  - buttons give a little when pressed; cards lift slightly under the mouse;
  - in the Article Queue the white highlight slides between All, Running, Needs You and Drafts, numbers that change slide in, new rows fade in, the step bars grow, and the article panel eases in (on a narrow window it slides in from the right);
  - the side menu's Article Queue number pops when it changes, and the green **Worker · running** dot breathes gently;
  - light and dark mode cross-fade.
- Every animation is short (at most a quarter of a second) and only moves or fades things, so it stays smooth on any PC. **Windows Settings → Accessibility → Visual effects → Animation effects** off turns them all off.

## Website icons

Every website shows its own icon (favicon) next to its name: on the Websites cards, the website's page, Website Control, the Overview, the Article Queue and History, Bulk Campaigns, the article page, Update to Latest, Content Refresh and Productivity.

- The app finds the icon on the website itself, the way a browser does: the icon its home page names (WordPress: Appearance → Customize → Site Identity → **Site Icon**), then `/favicon.ico`, then the Site Icon WordPress lists. No other service is asked.
- The icon is drawn again as a small picture and kept in `data\site-icons\`. It is checked again once a week, so a new Site Icon shows up by itself; a new website address is looked up at once.
- A website without an icon, or one that cannot be reached, shows its initials on a colour of its own instead (a site that could not be reached is tried again after half an hour, one without an icon after a day).

## The Settings page

**Settings** (Ctrl+, in the desktop app) has one menu on the left and shows one section at a time:

- **This app:** **General** (the look, New UI or Legacy, and **App updates**), **Help assistant** (the Gemini key) and **ChatGPT connection** (the extension's connection key).
- **Articles:** the defaults every article starts with: **Workflow & throughput**, **Content**, **SEO, links & images**, **Browser**, **Notifications** and **Advanced**. Long sections are split into parts with small headings (for example *Speed*, *Quiet hours*, *Approvals and review* in Workflow).
- **Find a setting** (above the menu): type a word such as *quiet*, *upscayl* or *gemini*. The list shows the matching settings and where they are. Click one, or press **Enter** for the first, and its section opens with that setting marked for a moment and ready to change.
- **Each setting is one row:** what it does on the left, its switch or box on the right. A warning (for example *Above 3 slots ChatGPT may rate-limit the whole account*) shows once, under the setting. A setting that only works while a switch is on (for example **Quiet from** and **Quiet until**) is dimmed with “Used while *Quiet hours* is on” and can still be changed.
- **Saving:** changes are kept while you move between sections; a dot in the menu marks a section with unsaved changes. The bar at the bottom lists them, with **Discard** and **Save changes** (or **Ctrl+S**), which saves every changed section at once. A value that is not valid (for example an empty number) is marked in red and its section opens. Leaving the page with unsaved changes asks first.
- **Links open their section:** for example `/settings#app-updates` (from the update notification), `#assistant` (from the Ask panel) and `#workflow` (from the quiet hours line in the top bar and the tray).
- **In a narrow window** the menu becomes one row that scrolls sideways, above the section.

## Windows notifications
**Settings → Notifications** (on by default): Windows itself shows a notification at the bottom right (and keeps it in the notification centre) when
- an article needs review or approval — also one from the workflow (“Workflow: article needs review”); more than 3 at once come as one notification with the count;
- ChatGPT is signed out in Automation Chrome (the articles wait and go on after you sign in);
- a bulk campaign finished;
- a new app version is on GitHub (“App update available”, once per new version, in the npm copy; the desktop app shows its own update in the tab bar).

A click opens the page. The worker shows them while it runs (Windows PowerShell's own notification, nothing is installed and nothing goes to an outside service); what was already waiting when they were turned on is not notified again. **Send a test notification** shows one right away; when it does not appear, Windows Focus assist / Do not disturb may be holding it back.

## Pausing work and quiet hours

- **Pause** in the top bar (also in the desktop app's tray and *File* menus) pauses new work with one click: no new ChatGPT prompt starts and no indexing request is made. Prompts already running finish, and everything else waits in the queue; nothing is lost. **Paused · Resume** starts it again.
- **Settings → Workflow → Quiet hours** does the same every night between two times (e.g. 23:00–07:00, this PC's clock; a range past midnight is fine). The top bar then says **Quiet hours**, and work goes on by itself when they end.

## Help assistant (Google Gemini, optional)

The **Ask** button in the top bar (also **Ctrl+K** → “Ask the help assistant”, and **Help / Setup**) opens a panel where you can ask how to do something or why something stopped, in any language. It always answers in English, with steps that name the page and the button, using the app's current state.

- **Set up once:** open [aistudio.google.com](https://aistudio.google.com/app/apikey), sign in with your Google account, **Get API key → Create API key**, and paste it in **Settings → Help assistant → Save**. **Test connection** checks it. Gemini Flash (newest) is the default; Flash-Lite allows more free questions per day.
- **The key** is stored encrypted (AES-256-GCM) in `data\credentials`, like the WordPress passwords. It is never shown again (only its last 4 characters), never logged, never put in a backup, and goes only to Google, in a request header.
- **What is sent:** your question, the conversation so far, and a short status of the app: the worker and ChatGPT states, the pause, article counts, the websites' names and sign-in states, a few settings, the articles that stopped or wait (keyword, step, the app's own message) and the last day's warnings. Never a password, key, cookie, prompt or article text. **What the assistant sees** at the bottom of the panel shows exactly that text.
- On Google's free tier, Google may use questions to improve its products; do not type private information in a question. The assistant only explains: it cannot change a setting or start work.

## Writers

- **Celebrity Article Writer**: six prompts in one ChatGPT chat (titles, research, long article, final article, FAQs, Quick Bio).
- **Celebrity 2 Article Writer** (owner request): your own celebrity prompt (Prompt Manager → Celebrity 2 → Article).
  - The title step is the Celebrity writer's: with or without a title from you, ChatGPT suggests titles. Your title only guides it.
  - The approved title goes into the prompt, and the post keeps it.
  - One answer gives the whole article: SEO title, meta description, URL slug, introduction, the direct answer (no heading), the **Family Profile** table, the sections with their source links, the conclusion and five FAQs.
  - A table ChatGPT puts into a code block is turned back into a table.
  - Every source link is opened and checked. A link that fails (for example a 404) keeps its text and loses the link.
  - Photos: the Celebrity writer's photo search and your uploads. The article keeps ChatGPT's order: conclusion, then the FAQs.
- **Celebrity Insight, Celebrity Story, Celebrity Editor, Celebrity Cloud and Celebrity Sixposts writers** (owner request 2026-12-26: “combine Celebrity and Celebrity 2 into writers with different methods, where ChatGPT adds its own analysis”; Cloud and Sixposts added 2026-12-31):
  - **Same frame as Celebrity 2:** the Celebrity writer's title step, the Celebrity category, its photo search, and one article in the Celebrity 2 format (SEO lines, introduction, quick answer, Family Profile table, sections, conclusion, five FAQs after it).
  - **Their own analysis:** every section ends with 1–3 sentences on what the facts mean (why it matters, how it connects, what others get wrong), and each writer adds an analysis section. The prompts forbid new facts in the analysis: no invented dates, numbers, quotes, events or private details.
  - **Celebrity Insight Writer:** research notes first (verified facts with sources, disputed claims, what is not public, what other pages get wrong, angles for analysis, reader questions); then the article from those notes with an **Our Analysis: …** section.
  - **Celebrity Story Writer:** a dated timeline first (a source per event, turning points, quotes, gaps, the arc); then the life told in chapters, each turning point explained, with a **What … Story Tells Us** section.
  - **Celebrity Editor Writer:** a complete researched draft first; then a senior editor's pass in the same format: facts checked against their sources, what cannot be confirmed removed, gaps filled, analysis added with an **Our Take** section, filler cut. The editor's version is the article.
  - **Celebrity Cloud Writer** (owner request 2026-12-31, short name **Cloud**): a question cloud first: the main question behind the keyword and its related searches, 12–20 questions readers ask, grouped into topics, each with a short answer and its source, marked **confirmed**, **single source**, **not public** or **false claim**; then an answer-first article: one section per topic in the order readers care about, each opening with the direct answer, then the sourced details and the analysis, a **What We Don't Know About …** section (German: **Was über … nicht bekannt ist**) and FAQs from the questions no heading answers. A question no page answers stays unanswered, never guessed.
  - **Celebrity Sixposts Writer** (owner request 2026-12-31, short name **Sixposts**): the six most important verified things to know about the person first, each with its sources and why it matters; then an article of six numbered sections (“1. …” to “6. …”), each the fact, the details and why it matters, and a **The Bigger Picture** section (German: **Das Gesamtbild**). When fewer than six things are reliably documented it writes fewer (at least three) and never pads.
  - Their prompts are in **Prompt Manager** under each writer, and can be edited. A research answer that is too short or names no sources is asked again. When the analysis section is missing, the article is still written and the note says so.
- **Tigram Article Writer**: general topics, one article prompt.
- **Safe Bio Writer** (owner request 2026-12-20, after the research on Google's 2025–2026 updates): a person article that is researched first and fact-checked. Use it for celebrities' relatives and lesser-known people.
  - **Steps:**
    1. **One person, one website** — stops when another of your websites already has an article about this person (Google lists running several sites to hide scaled content as spam).
    2. **Research with sources** — ChatGPT searches the web and returns a fact sheet: every fact with its source page, what is not documented, conflicts between sources, errors other sites repeat, privacy flags, a verdict (WRITE, SHORT or SKIP) and how many searches it ran.
       - Every research prompt opens a **new ChatGPT chat** and is **sent as it is**: the app does not choose ChatGPT's **Web search** tool (owner request 2026-12-31; from 2026-12-29 to 2026-12-30 it did). The prompt itself asks ChatGPT to search the web and to say how many searches it ran. The titles and the article are then written in a new chat, from the checked fact sheet.
       - When ChatGPT answers without searching (for example "the six web searches were not completed", or no source page at all), the app does **not** stop for you: it puts that answer aside and asks again in a new chat, as often as **Settings → Workflow & throughput → Automatic retries per stage** allows (2 by default, so 3 tries).
       - Only when ChatGPT still does not search, the article stops as **Failed**: “ChatGPT answered from memory without searching the web, so its facts could not be checked against sources.” Press **Retry** to send the research again, or cancel the article. An article is never written from facts ChatGPT did not look up.
    3. **Titles** — only from the checked facts. A title that promises something the research did not confirm (net worth, age, marriage, children) is left out.
    4. **Article** — written only from the checked fact sheet: the answer first, what other pages lack (unique facts, the person's own words with outlet and year, a short timeline, corrections of common errors), an optional facts table (only checked rows), at most 3 optional FAQs, and a **Sources** list at the end. No keyword counts and no word count.
    5. **Fact check** — in a new ChatGPT chat, every sentence is checked against the sources. Unsupported sentences are removed; nothing may be added (a version that adds or rewrites is asked again).
  - **What the app decides in code** (whatever ChatGPT says):
    - a fact needs a real source address; bio, age/height and net-worth sites, fan wikis and forums are never sources;
    - birth, family, death and money facts need two sources, or one primary source (the person's own words, an interview, a memoir, an obituary, an official record);
    - net worth only for public figures in their own right;
    - a fact that was left out is named only by its kind in the writing prompts (for example "birth date"), never with its value.
  - **It stops before writing** (the article waits in **Needs review**, the reasons on the article page and the research on the **Research** tab) when:
    - the person is a **child** (under 18) — never written, also not when you approve;
    - the person is a **private person** with no public role of their own;
    - the sources do not clearly confirm who this is or the family relation;
    - the verdict is SHORT or SKIP;
    - fewer than **3 reliable websites** stand behind the facts;
    - the research found nothing that typical pages lack;
    - the research has **no fact with a source** at all (nothing to write from).
  - **To write it anyway** (not for a child, and not without one sourced fact): **Approve despite review reasons…** with your reason. The reason is saved and shown with the article; it lets only that stop pass, not the later checks. Without one sourced fact ChatGPT could only refuse or invent, so that article is never written anyway.
  - **Retry** on a research stop **researches again** (in a new chat); the earlier research is kept as history. **Approve despite review reasons…** keeps the research you see on the Research tab.
  - **After the fact check:** a birth, family, death or money claim it could not verify keeps the draft from being published automatically (it is still saved as a WordPress draft for you to check).
  - **Photos:** only Wikimedia Commons (with credit) and your uploads, no web image search. No photo is fine.
  - **Category:** like the celebrity writers, always the website's "Celebrity" / "Prominente".
- **Category:** a celebrity article (Celebrity, Celebrity 2 and Safe Bio) always goes into the website's **“Celebrity”** category (German websites: **“Prominente”**; “Celebrities” and “Promis” count too). Nothing to choose, and ChatGPT is not asked.
  - Without such a category the article waits with a message: create it in WordPress, then Websites → the website → Sync categories.
  - Tigram articles keep the category you choose, or ChatGPT picks one.
- **Your own writers (Writers → New writer):** build a writer without code.
  1. Give it a name and choose where it starts: Celebrity 2 (its prompt copied), Celebrity, Tigram, an empty person writer, an empty general writer, or a copy of one of your writers.
  2. On its page:
     - **Basics:** about a person (photos of the person, a facts table, family-claim checks) or any topic (generated images).
     - **Title step:** the app's title step, your own title prompt, or none (the example title, else the article's own title).
     - **Article prompt:** buttons insert `{{keyword}}`, `{{selected_title}}`, `{{secondary_keywords}}`, `{{language_variant}}`, `{{word_range}}`, `{{faq_count}}`, `{{table_heading}}` …; a preview shows it with example values; every save keeps the earlier version.
     - **Answer rules:** words, FAQs (exactly or about; 0 = none), conclusion, SEO lines, no lists, and for person writers the facts table (required, optional or none) and its H2 heading.
     - **Category:** always “Celebrity”, always one category by name (with its German name), or chosen per article (else ChatGPT chooses).
     - **Photos & links:** photos, the link check, internal links, the app's SEO brief (off: the prompt is sent as written).
     - **Photo prompts** (with photos on): **the app's** (Tigram's image plan and image prompt, or Celebrity's photo search, as edited in Prompt Manager), or **my own** for this writer only.
       - General writers get an **Image plan** prompt and an **Image generation** prompt.
         - The plan's answer needs the lines `IMAGE 1 PROMPT: …` / `IMAGE 1 ALT: …` for images 1 to 3 (1 is the featured image). A missing line gets the app's default description.
         - The image prompt needs `{{image_brief}}`, that picture's description from the plan.
       - Person writers get a **Photo search** prompt; it needs `{{person_name}}` (or `{{keyword}}`). The photo check stays the app's.
       - Your own prompts start as a copy of the app's. They are checked like the article prompt and keep their versions; you also find them in Prompt Manager under the writer.
       - Duplicate, Export and Import carry them. Back to the app's: the app's prompts are used again, and yours stay saved.
     - **Keywords:** phrases that send a keyword to this writer by themselves; person writers can be offered for person keywords.
     - **Test:** paste one ChatGPT answer to your prompt and see what the article would get (words, FAQs, table rows, SEO lines, sections, the article itself), or why it would be asked again. Nothing is sent to ChatGPT or WordPress.
  3. **Make active** when the checklist on the side is complete: the writer is then offered in Single Article, Workflow, Bulk Campaigns and website routing rules, and runs with the same steps and quality gate as the built-in writers (drafts only unless the website allows publishing).
  - **Back to draft / Archive** hide it again; its articles still finish. A writer no article used can be deleted.
  - **Export / Import** (to keep a backup, or to move your writers to another PC):
    - **Export** on a writer's page downloads that writer as a file (`writer-<name>.json`). **Export all** (Writers → Your writers) downloads all of them (`writers-<date>.json`).
    - The file holds each writer's name, settings and current prompts. It holds no passwords, keys, websites or articles.
    - **Import** (Writers → Your writers) reads a file made with Export and first shows every writer in it. For each one you choose:
      - **Add as a new writer:** it is added as a draft. If its name is already used here, it gets a free name, which you can change.
      - **Update “…”:** used for the same writer here. Its prompt becomes a new version, and the old one stays under Versions. Its settings are replaced by the file's. Its name and status stay.
      - **Skip.**
    - A writer whose settings or prompt would be refused on its page (for example an unknown `{{variable}}`) is shown with the reason and can only be skipped.
    - A tick box makes the writers that were active in the file active here too, each only when its checklist is complete.
- **Choosing the writer:** for a person keyword the app no longer chooses by itself. You choose **Celebrity** or **Celebrity 2**: in Add keywords per line, with **Person keywords** for all of them at once, or with **Writer for all**. Clear general topics still go to Tigram.

## Images

- **Image Template** (sidebar) — a per-website designer on a true 1920×1080 canvas for the featured image and, optionally, body images, with a **Celebrity** and a **Tigram** template set (**Copy from Celebrity / Tigram** copies one into the other). Photo places can be rectangles or **circles with a coloured ring** (*Circle photo slot*, preset *Photo with circle photo*), or any shape you draw with the **pen** (*Pen photo slot*: the photo is cut to it). **Pen shape** (key P) draws your own shapes and lines like Illustrator's pen: click for corner points, click and drag for a curve, click the first point to close (Enter or a double click finishes, Backspace removes the last point, Esc cancels). On a selected pen layer, drag the squares to move points and the round handles to bend curves (Alt: one side only); double-click a point to switch corner ↔ curve, double-click the line to add a point, Alt-click a point to remove it. *Use as photo slot* turns a closed pen shape into a photo place. Tigram's featured picture goes into the Tigram featured design (ChatGPT draws it without text; the design writes the title) unless *Use the featured design for Tigram featured images* is off. Drag/resize/rotate, layers, undo/redo (Ctrl+Z / Ctrl+Shift+Z), snapping (hold Alt to bypass), arrow-key nudge, zoom/fit, presets (single photo with corner logo, split photo with centre logo), logo upload (PNG/JPEG/WebP or SVG, which is sanitized and rasterized), fixed photos, accent colour, and Polotno-style JSON import (image URLs are never fetched; nothing in the file is executed). **Text fonts:**
  - 4 system fonts plus 20 free fonts that ship with the app: Arimo (Helvetica / Arial look), Inter, Roboto, Open Sans, Montserrat, Poppins, Lato, Raleway, Nunito, Oswald, Bebas Neue, Anton, Archivo Black, Barlow Condensed, Playfair Display, Merriweather, Lora, DM Serif Display, Dancing Script and Pacifico.
  - They look the same on every computer: nothing needs installing, because the picture is drawn from the font files in `public/fonts`, each with its license.
  - Helvetica itself is not free to ship; Arimo has the same letter widths.

**Working with the editor:**
  - On wide screens the editor stays in view while you scroll the panels on the right.
  - The selected layer's settings come first; for a text layer, its text and font come first.
  - **Edit / Real output** above the canvas switches to the picture drawn by the same renderer the article pipeline uses.
  - **Check final size** shows the real output size against your byte budget (Settings → SEO).
  - Colours use the app's own colour picker (area, hue bar, hex / R G B, eyedropper in Chrome, swatches including the accent).
  - Workflow slot times use the app's own time picker.
- **Article → Images tab** — rendered images with alt text, the photos that were collected, your own uploads (used before anything searched or generated) and “Don’t use” for any source photo. **Regenerate images** re-renders and updates the same WordPress draft. **Use my photos only** (beside it, once you have uploaded a photo) makes the images from your uploads alone: no ChatGPT image search or picture, and no photo collected before. Your photos go into the featured image, body 1 and body 2 in upload order (or where you chose Featured or Body); a place left without a photo stays empty — e.g. 3 photos for a two-photo featured design and two body images fill the featured image and body 1. The next **Regenerate images** works as usual again.
  - **Auto / Featured / Body** on every upload and collected photo (owner request):
    - **Featured** puts it in the featured image (a two-photo design takes your featured photos first);
    - **Body** puts it in a body image;
    - **Auto** lets the app choose.
    - Your choice comes before the app's own order and its checks (also for a photo the checks had put last). More photos chosen than places: the extra featured ones go to the body; an extra body one is left out, and the tab says why.
    - The chip on a photo says where it is used (*used: featured*, *used: body 1* …).
    - **General writers** (Tigram and your general writers): a picture ChatGPT made earlier is kept for its place when you choose one; only the other places are drawn again.
    - The choice applies at the next Images run (Regenerate images).
  - **Adding your photos:** **Upload photos**, or drop picture files anywhere on the Images tab, or copy a picture (right-click → *Copy image*) and press **Ctrl+V** on the tab. PNG, JPEG, WebP or GIF, up to 12 MB each, 8 at a time.
  - They are added in the order you add them, and that is their order in the article. A pasted picture is named after the time it was pasted.
  - A picture dragged straight from another web page arrives only as a link. The tab then says to copy the picture and paste it instead.
- Celebrity articles collect a bounded photo gallery, as in the earlier tool. Your own uploads (Images tab) come first. **When your uploads fill every place** (the featured design's photos plus the two body images), only they are used: no image search, no earlier photos and no photo check, also on **Regenerate images**. Your uploads go to the featured image, body 1 and body 2 in the order you uploaded them (a two-photo featured design takes the first two). When they are fewer, the photos collected before for the article, then the source below, add the rest; your uploads are never checked or moved down. The source is **Settings → SEO, links & images → Celebrity photo source**:
  - **ChatGPT image search gallery (default):** ChatGPT is asked, in the chat the article was written in, to search the web and show photos of the person. The extension opens the gallery, steps through it and saves the pictures; pictures on other sites are downloaded by the app (12 MB cap, private hosts blocked). ChatGPT's viewer works only on a page that is on screen: in the desktop app, a ChatGPT tab that is behind the dashboard or in the tray comes to the front for the few seconds the photos take, then the app shows what it showed before.
  - **Wikimedia Commons**, or **the gallery first with Commons as a fallback**.

  Pictures under 250 px and exact or near-duplicates are skipped. When ChatGPT answers with text only, it is asked once more in a new chat. Your featured template gets its photos first (a two-photo design gets two photos); the body images get the rest, and no photo is used twice.
- **As in the earlier tool (`markroger12/automation-old`):**
  - **Celebrity:** up to 10 gallery photos. **A collected photo (ChatGPT, Commons) is used until you press “Don't use”** (owner request): after your uploads, it fills the places still free. A photo that looks like a cropped copy of another one (the same faces in the same moment) comes last. On the Images tab, an unused photo says why. Photos with a clear face come first, the biggest face first, and soft (blurry) photos go last. The **photo check** (**Settings → SEO → Celebrity photo check**, on by default as in the earlier tool) shows the photos to ChatGPT in the article's chat, which says which ones carry a watermark or are another site's collage (photos side by side, a circle or frame drawn over people). Watermarked photos go last. A collage is never half of the featured image while there is another photo (it takes one only when every photo found is a collage), and it fills a body image only when one is still free. The alt text is “Name – what the photo shows”. **Regenerate images** uses the switch as it is today. A photo much taller than its place is shown whole on a blurred copy of itself instead of losing the face. A face or a person is never cut: when the people in a photo do not all fit its place (e.g. a group photo in half of a two-photo featured design), the photo is shown whole on a blurred copy of itself, and a narrow place takes an equally good photo whose people fit it, leaving the wide group photo for the 16:9 body image (needs the face detector; Framing “Center” or “Top” on the place crops anyway). A featured design with two or more photos takes photos with at most 2 people each; when there are not enough, it allows 3, then 4 and so on, place by place, and the Images tab says so. A single-photo featured design takes any number of people. When your featured design has more photo places than the photos found (e.g. one photo for a two-photo design), ChatGPT is asked for photos once more in a new chat; only when that brings nothing more is the built-in single-photo design used, and the Images tab says so. People are the faces and the people the detectors find; a crowd whose faces are turned away can count low. **Regenerate images** uses the photos collected before for the article again (*Don't use* on the Images tab leaves one out) and searches again only when they are fewer than four; a post the workflow already scheduled in WordPress gets the new images before its slot and stays scheduled.
  - **Tigram:** the three pictures are made one after another in the article's chat (a second try goes to a new chat). The featured picture carries a short title written by ChatGPT (the title before “:”, at most ~45 characters). The body pictures are simple flat illustrations without text. A picture ChatGPT hands back twice, or a missing one, is asked once more in a new chat.
  - **Every picture carries the website's logo:** without a body template, the logo goes in a corner.
- **Image tools from the earlier tool (optional):** The **face detector** (MediaPipe BlazeFace) and a **person detector** (MediaPipe EfficientDet-Lite0, 7 MB, so someone whose face is turned away or too small is not cut either) are downloaded into `data\tools\mediapipe` by `npm run start:all` / `dev:all` the first time (or by `npm run tools:install`). Photos with a face then come first and crops centre on the faces (locations only, never who it is). **Small or soft photos** are improved before cropping (**Settings → SEO → Enlarge small celebrity photos**, on by default):
  - **Upscayl** (the remacri-4x model of your earlier tool) enlarges a photo its place would stretch more than 2×, and sharpens a soft one.
    - `npm run start:all` (or `npm run tools:install`) downloads it the first time, about 40 MB: release 20251207-174704 of `upscayl-ncnn` and the model files from the Upscayl app.
    - Each file is checked against its pinned SHA-256 before it is kept; a file that differs is refused, and nothing is installed.
    - It goes into `data\tools\upscayl`. A copy you put there yourself (or one folder below) is used too.
  - **Built-in sharpener:** a photo stretched 1.3–2× (for example a 512-pixel photo in a half of the two-photo design), and any photo when Upscayl is missing or fails, is enlarged in 2× steps with Lanczos and an unsharp mask instead of one plain stretch. This takes well under a second; it gives less detail than Upscayl.
  - A missing tool never stops an article. The Images tab says which one was used.
- General articles ask ChatGPT for an image plan and three images through the extension. Missing images never block the text: the draft continues without them, or waits for review if the site requires images. No image-rights or licensing checks are performed (owner decision); the source URL is stored for reference only.
- After updating, reload the extension in Automation Chrome (version 3.1.0 adds image capture; 3.1.1–3.1.5 make prompts and answers readable on the new ChatGPT “Chat / Work” layout and recover an already-sent prompt after a page reload; 3.2.0 saves the image-search gallery for celebrity photos and asks for two more image hosts; 3.2.1 says exactly where the composer's text differed when a prompt cannot be placed; 3.2.2 accepts the space ChatGPT's composer puts after “](” in a link; 3.2.3 finds generated pictures as the earlier tool did, takes only the answer of its own prompt, and brings a hidden ChatGPT tab to the front while a picture is drawn; 3.2.4 finds the chat composer in the “Work” layout and lists the page's text boxes when it cannot; 3.2.5 reloads a ChatGPT page that stopped working — no composer or no Send button — once before the prompt is sent, and every retry after such a stop starts on a freshly loaded page; 3.2.6 also takes celebrity gallery pictures the ChatGPT page shows only as broken-picture icons, and the app downloads them from their address; 3.2.7 saves every picture of the gallery viewer (not only the 3 thumbnails shown) and leaves out the “Writing” label of ChatGPT's writing block; 3.3.0 requests indexing in Search Console (URL Inspection → Request indexing) and adds access to `search.google.com` — if Chrome asks to approve it, approve; 3.4.0 saves a copy of the Search Console page after each request, so the app can show a screenshot as proof (new `pageCapture` permission); 3.4.1 inspects the URL as you do — types it into “Inspect any URL in …” on the property's Search Console page — instead of opening a link Google answered with “404”; 3.4.2 saves the large picture of every gallery photo when ChatGPT's viewer slides or fades its pictures, or has no “Next” button — it then opens each photo by itself — and writes what it saw in the task log; 3.4.3 finds the dashboard by itself on this computer's ports 3000–3010 when it does not answer at its saved address, for the desktop app, which starts on a free port; 3.4.4 no longer takes Google's invisible reCAPTCHA for a check, so Search Console's live test is waited for and the screenshot saved, and when Google really shows a check it brings the tab to the front with a notification and waits for you; 3.4.5 opens a window for an indexing request when Automation Chrome runs in the background with every window closed; 3.4.6 leaves ChatGPT to the desktop app's own ChatGPT tab while that is connected — badge “APP”, no ChatGPT tab, no prompt taken — and keeps Search Console; 3.4.7 saves every photo of a gallery that shows fewer tiles than it has — e.g. 3 tiles with “5” on the last — by reading that count and stepping through the viewer with its Next arrow even when it has no name, with the arrow keys, or with the viewer's row of small pictures, and writes in the task log how it stepped; 3.4.8 makes sure Search Console's “Indexing requested” is on screen before the page is saved as proof; 3.4.9 finds ChatGPT's picture viewer also when it is a full-screen layer and the page keeps other, hidden dialogs, reads its “1 of 10”, waits for each picture to load after →, and tries the arrow keys when → changes nothing; 3.5.0 reloads itself from the `extension\` folder after an app update, when idle (no reload by hand from now on, with Load unpacked), and saves a copy of the page's structure — never its text — when it takes fewer gallery photos than ChatGPT shows or Search Console's answer may be missing from the proof, under Logs / Diagnostics → Page structure copies; 3.5.4 is the 3.5.0 code again, at the owner's request — the gallery, “still generating” and stall changes of 3.5.1–3.5.3 are taken back, and it reloads itself like 3.5.0; 3.5.7 takes every photo of ChatGPT's gallery — e.g. 3 tiles with “10” — also when the desktop app's ChatGPT tab is not on screen: a tab whose page is not drawn comes to the front for the gallery and goes back afterwards, the viewer is clicked a second time when the first click opens nothing, and the task log says so; 3.5.8 also takes the photos ChatGPT shows as “Unverified image”: it presses “Load image” and then “Load image” in ChatGPT's question, as you would, keeps each photo's address for the app to download, and the task log says how many it loaded; 3.5.9 also recognises a photo-search answer that ChatGPT shows as a row of photos with one caption line, or with photos only, instead of waiting 600 s for an answer it did not see. If an answer is still not recognised in time, the failure says what the page showed under Logs / Diagnostics → Failing page snapshots, and a copy of that part of the page's structure — never its text — is saved under Page structure copies; 3.5.10 makes sure a prompt reaches ChatGPT before it waits for the answer: when ChatGPT does not take a Send click — the prompt is still in the composer — it presses Send once more, and when it still does not take it, the page is reloaded and the prompt typed again (nothing was sent, so nothing is sent twice); when the composer emptied but no message appears within a minute, the page is reloaded and the conversation checked: a prompt found there is answered as usual, otherwise the article stops for review with “the prompt is not in this conversation”, and **Retry** sends it once more).
- **Alt text** is checked for every rendered image:
  - “Image of …” is dropped and long text is shortened to 125 characters;
  - file names, web addresses, one-word labels, keyword stuffing and the same text on two images are replaced with a neutral text (the article title for the featured image, “*Subject*: article image 2/3” for body images);
  - every change is listed in the image notes. Alt text you edit in the article wins.
- **File names from the keyword** (owner request): an article's images are uploaded as `example-keyword.webp` (the featured image), then `example-keyword-2.webp`, `example-keyword-3.webp` … for the images in the article, in their order. The keyword is written in lower case with “-” between words; accents are dropped, and on German websites ä/ö/ü/ß become ae/oe/ue/ss. When the name already exists in the Media Library, WordPress adds “-1”. The file keeps its format (`.webp`, `.jpg` or `.png`). Images already in WordPress keep the name they were uploaded with.
- **Uploads happen once.** Each upload is sent with a unique attachment slug (the keyword plus a short tag), so if an upload's answer is lost (timeout), the next attempt finds it in the Media Library instead of uploading it again. An image that cannot be uploaded is left out of the draft with a note; the text is still saved.

## WordPress health

Each website page has tabs — **Session & categories**, **Health**, **Settings**, **Writer rules** and **Publishing** (the tab is kept in the address). **Health** shows only measured results, kept for 30 days:
- session tests;
- whether the REST API answers the logged-in account;
- the account's permissions (create posts, upload images, create tags);
- the detected editor and Rank Math;
- every draft save (with duration) and media upload.

The overall status is *healthy*, *needs attention*, *failing* or *no data yet*, with the reasons. **Test session** runs the checks again.

- **Articles stopped at a WordPress step** (draft save, Rank Math, verification) are listed there. **Re-save selected** gives each one “Save to WordPress again”:
  - the stored draft is reopened, never duplicated;
  - a draft edited in WordPress still stops for your decision;
  - it is refused while the site is paused or logged out.
- **Edited in WordPress?** When a draft was changed in WordPress after the app saved it, the app never overwrites it by itself, and the article stops for a choice of version.
  - **Approve** does not help here: it cannot decide which version to keep, so it says so. The same goes for the queue's Approve selected and the workflow's Force continue.
  - The article page offers **Keep the WordPress version** (the WordPress text becomes the article's text in the app, the app's version is kept as a revision, and the WordPress steps finish) or **Overwrite with the app version**.
  - **See what changed** opens the WordPress tab's **Changes made in WordPress**: the text only in the WordPress version next to the text only in the app version.
- WordPress's own “session expired” pop-up counts as logged out. An account that may not write posts stops with that reason instead of a generic error.

## Humanizer per website

The editorial humanizer is **off by default**. To turn it on for a website, go to Websites → edit → **Humanizer: On**. **Inherit global** follows Settings → Content. Updating turns the global switch off once; websites set to On keep it.

## The article page

- **Tabs** stay on one row: Overview, Titles, Research, Editor, SEO, Images, Links, Humanizer, Originality and WordPress. The technical tabs (**Stages**, **Prompt / Response**, **Logs**, **Conversation**) are under **More**.
- **Overview:**
  - **Progress** on top shows every step of this article in order: done (with its time), running (its time so far and the usual time), waiting, failed or still to do, a progress bar, and about how long is left. The estimates come from this PC's own finished articles (the median per step; a step needs 3 finished runs before it gets one), and the card updates every second while a step runs;
  - the secondary keywords show as chips (8, then **+N more**) and the options in words;
  - the scores show as chips (Rank Math only when read from WordPress);
  - the timeline shows the time between steps;
  - long incident texts are shortened, with **more**.
- **Quality report** (top of Overview):
  - a summary line counts the hard stops and warnings;
  - **hard stops** are in a red box (“fix these first”);
  - **warnings** are grouped by where they come from (Research evidence, Article, SEO, …), each group with its link (e.g. **Open Research Evidence**) and one short line per warning with the quoted text. Click a line for the research notes and what to do. The first 4 are shown, and **Show all** shows the rest;
  - the checks (SEO readiness, Structure, Research evidence, Duplicates, Links, Images, Rank Math, WordPress) are small tiles with a green, amber or red dot.
- **Research:** each source page is listed once (ChatGPT cites many pages twice, with and without `?utm_source=chatgpt.com`), as the site and the page.
- **Images:** three tiles show which image is there or missing. The steps are under **How the images were made**.
- **Links:** each external link shows its phrase, then the site and the page on one line.
- **Internal links (two per article):**
  - **The end line:** an “Also read:” line at the end. On a website's **Settings** tab, **End link** has two switches, one or the other: turning one on turns the other off. For all websites: **Settings → SEO, links & images → End line links to**.
    - **Previous article** (the default, as in the earlier tool): the article the app wrote before for the same website. If that article is still a draft, its planned address is used; without a previous article, the most related post.
    - **Related article (random if none):** the most related published post. When no post shares the article's topic, a random published post (the same article keeps it when the step runs again).
    - There is always a link when the website has a published post that opens; each one is checked first. With both switches off there is no end line. **Follow the global setting** puts the website back on the setting for all websites.
    - The Links tab's heading says which kind it is, and a note says when a random post stood in for a related one.
  - **Related article, in the middle:** the most related published post of the website (else one of the same category), never the same post as the end line. It goes on words the article already uses, for example the person's name or the related post's keyword. When no word fits, it becomes an “Also read:” line between two sections (never before the first H2, in the Quick Bio, the FAQs or the conclusion). The article text is never changed for it, and the article's own subject is never linked away.
  - Each link has **Automatic** and **Remove**. The related link also has **Choose the word**: type the words it should go on. If the article does not use them, the line in the middle is used, and a note says so.
  - The list of the website's posts has **At the end** and **In the middle** to pick a post for either link; the chosen ones are marked.
  - Each link can be turned off: **Settings → SEO, links & images → Internal link: end line (“Also read”)** and **Internal link: related article (middle)**. On a website's page: both **End link** switches off, and **Internal link: related article (middle)**.

## Review, notes and deleting

- **Hold articles for review** (Settings → Workflow) is **off by default**:
  - review reasons never stop an article; they are shown as **Notes** on the article page — grouped by where they come from (Research evidence, Duplicates, Article, …), one short line each with the quoted text under it; click a note for the research notes and what to do, and use the group's link (e.g. **Open Research Evidence**) for the full page. The first 4 are shown, **Show all** shows the rest;
  - the WordPress draft is saved and the article is COMPLETED;
  - a draft with a serious problem (for example research notes left in the text, or much of its wording repeating another article) is still saved, but a workflow never publishes it automatically, and its keyword says why. To publish it anyway, select the keyword in the workflow's keyword queue and use **Force continue**: the dialog lists the problems you accept, and the draft is published at the next free slot (only where publishing is allowed). This is recorded in the audit log; Retry would only stop again.
  - Turn the switch on for the old *Needs review* behaviour.
- **Same-site duplicate keyword:** this still pauses before any ChatGPT work. **Approve selected**, **Allow duplicate and continue** and **Approve despite review reasons** all let it continue.
- **Fast filters** (owner report 2026-12-28): in the Article Queue and Article History, a status tab, website, writer, sort or page shows its articles at once, however many articles you have:
  - a list you looked at a moment ago appears immediately and is then refreshed;
  - the search waits until you pause typing;
  - while new rows load, the old ones are dimmed under a thin moving bar (only when it takes longer than a moment).
- **Regenerate a step for many articles:** select the articles in the Article Queue and press **Regenerate step…**:
  - choose the step; each choice shows how many of the selected articles have reached it (and how many failed there, which is chosen first);
  - the window lists the steps that run again and how many articles are skipped, and why (their writer cannot regenerate that step, or they have not reached it yet: **Retry** continues those);
  - it works like **Regenerate** on an article's Stages tab: the steps before it are kept, earlier results stay in the article's history, and changes made in the Editor are saved as a revision first.
- **Delete articles:**
  - use the bin icon on a queue/history row, **Delete selected**, or **Delete** on the article page;
  - this removes the article from the app only. WordPress drafts and posts stay;
  - a report of each article is saved in `data\backups\deleted-articles` first;
  - a running article stops and is deleted when it stops.
- **Delete campaigns:** **Delete** on a campaign's page removes it, with or without its articles.
- **Delete workflow keywords:** select rows in Workflow → Keyword queue and choose **Delete**; tick the box to delete their articles from the app too.
- **A deleted article can be written again:** its WordPress post (never changed by the app) no longer counts as “already published” in Bulk Campaigns or the duplicate check. If that post is still published, trash it in WordPress when you do not want two posts.

## Editorial tools

- **Humanizer** (Editorial Tools → Humanizer): edits a saved article or pasted text paragraph by paragraph, in batches of about 1,200 words, through your ChatGPT session. Each rewrite is checked against **fact locks**: numbers, dates, quotations, names, links, bold/italic text, the keyword count, the language, a single paragraph, hedging such as “reportedly”, and length (±20 % by default). Any violation keeps the original paragraph and records the reason. Results show side by side with editorial diagnostics (empty phrases, repeated openers, sentence rhythm). It does **not** compute an “AI detection” score. A result reaches an article only when you click **Apply**, and the WordPress draft changes only when you re-save it.
- The same humanizer runs inside every article as the HUMANIZE stage, always starting from the unedited text. Settings → Content controls whether it is on, which paragraphs it edits (all or only flagged ones), the batch size and the length tolerance.
- **Plagiarism Evidence** (Editorial Tools → Plagiarism Evidence, or an article's **Originality** tab): compares a saved article or pasted text with your other saved articles (all websites), the pages it links to (up to 10), up to 10 URLs you add, Wikipedia extracts for the topic and — only if you put a `SERPER_API_KEY` for the licensed Serper search API in `.env` — web pages found for a few distinctive passages. It shows **identical runs of 8+ words** (verified word for word in the source) and **closely matching sentences** side by side with their source, plus a coverage list of everything that was or could not be compared. Quotations and text that recurs across your own site are not counted. There is no plagiarism score: read the evidence and decide. Search engine pages are never scraped; without a key, everything else still works.
- **Celebrity Writer 2.0 is retired.** Old 2.0 articles stay readable (outputs, post IDs, logs, prompts) but can't be run, queued or edited. If a backup is ever needed, the retirement migration's changes can be undone with `npm run db:rollback-retirement -- <backup-file>` from `data\backups\migrations\`.

## Campaigns and workflow

- **Bulk Campaigns** (sidebar → Bulk Campaigns → New): paste keywords (one per line, `keyword | secondary1, secondary2 | example title`, CSV or tab-separated columns from a spreadsheet; up to 1,000 rows) or load a file. The preview checks every row before anything is created: the writer (the Smart Router picks Tigram for clear topics; for person keywords and unclear ones you choose Celebrity, Celebrity 2 or Tigram), website and category, exact and near duplicates, existing tasks and already-published posts. Fix rows in the preview, then create; one article is queued per ready row and nothing is ever duplicated, even after a restart. Pause, resume, cancel, per-row retry/corrections and CSV export are on the campaign page. **A line marked “duplicate?”** (the same or a very similar keyword as another line, an existing article or a published post) waits for you: when it is a different article (e.g. “Anna McEnroe” next to “Ava McEnroe”), press **Write anyway** under its reason — or select several lines and press **Write anyway** in the bar above the table — and it is queued as its own article; the duplicate check of the article itself lets it through too. **Campaigns never publish.**
- **Keywords** (sidebar → Keywords, owner request 2026-12-27): your keyword library.
  - **What is in it:** every keyword you used before, fetched by itself from your articles, campaigns and workflows; and the ones you add.
  - **Adding:** paste your sheet with its header (**Primary Keyword**, **Secondary Keywords**, **Title**, **Related Details**) or load a CSV/TXT file. Empty entries in the secondary list (",,,,") are dropped. A keyword already in the library gets the new title and details, and its secondary keywords are merged.
  - **The list:** search (keyword, title, related details), and each keyword's websites. Choose a website to see the keywords **not used there** yet, or the ones used there.
  - **Remove from library** hides a keyword for good: it is not suggested or fetched again (paste it again to bring it back). Articles, campaigns and workflows are not changed.
  - **Suggest from Keywords** (Bulk Campaigns, Single Article, Workflow → Add keywords, and the Keywords page): choose how many, and the app picks that many at random from the keywords **not used on that website**. Used means: an article there (a cancelled one does not count), in its workflow, waiting in a campaign for it, or a published post of it. **Shuffle again** picks others; untick what you do not want, then **Add**. The keywords go into the keyword box in your sheet format. Single Article fills in the keyword, its secondary keywords and the title.
  - Bulk Campaigns and the workflow read the **Related Details** column too (kept as the line's notes).
  - **Language and type** (owner request 2026-12-28): each keyword is **English or German** and **Celebrity or Tigram**. Suggestions are only in the **website's language** (an English website never gets a German keyword) and of the type you choose: **Celebrity**, **Tigram** or **Both**. The window starts on the type the writer needs.
  - **A German website makes a keyword German** (owner request 2026-12-30): a keyword used on a German website (its **Used on** names one) is always **German**, even when its words are English and even if ChatGPT or you said English before.
    - It is never listed under **English** and never suggested for an English website.
    - Its panel says “Used on a German website, so it stays German” under **Set it as**, and its **English** button is locked.
    - **Set as: English** leaves such keywords German, and the message says how many stayed German. Their type (Celebrity / Tigram) can still be changed.
    - “Used” means the same as for suggestions. When its only article there is cancelled, it stays German until you set it otherwise.
  - **How many of each** (owner request 2026-12-29): with **Both**, the window has two numbers instead of **How many**: **Celebrity** and **Tigram** (for example 7 and 3). You get that many of each, celebrity keywords first, then Tigram ones, each with its type shown.
    - The number on each type button is how many unused keywords of that type the website has.
    - When fewer are unused than you asked for, all of them are suggested and the window says so.
    - The list updates a moment after you type, and the window remembers your split for next time.
    - On the Keywords page, choose **Both (how many of each)** under Type. Single Article, which picks one keyword, keeps one number.
  - **No guessing in suggestions:** a keyword is suggested only when its language and type are **confirmed**:
    - by you: choose them when you paste, use a Language or Writer column, or select keywords and press **Set as: English / German / Celebrity / Tigram**;
    - by its own articles: the website's language and the writer used;
    - or by ChatGPT. Everything else is guessed from its words and sent to ChatGPT in batches of 100, between articles. Until then it shows **checking…** and is not suggested.
  - **Unsure:** what ChatGPT cannot tell is marked **unsure: set it**. It is never suggested until you set it (filter **Unsure: set them**).
- **Workflow** (sidebar → Workflow): a keyword queue per website. **Settings** and **Add keywords** (top right, next to the website) open in a window; the queue fills the page:
  - **Add keywords → Preview** lists the keywords with a **writer** each (Celebrity, Celebrity 2, Tigram or Choose later). A person keyword is marked “(person)” and waits for your choice. **Person keywords** sets the writer of all of them, and **Writer for all** sets every line. A writer chosen there is saved as yours (the queue's “Chosen by you”);
  - **which writer writes a keyword:** a writer you gave the keyword — chosen in Add keywords, with **More → Writer**, or by your writer's own keywords or the website's routing rules — is always used. **Settings → Writer** (“… for keywords without a writer of their own”) takes the other keywords: those whose writer was only detected, or not chosen yet. The queue's **Writer** column shows the writer that will be used, “(workflow)” when it is the workflow's, and once an article started, the writer it is written with. (Before 2026-12-05 the workflow's writer replaced every keyword's writer, also one you had chosen.);
  - **Keyword ideas** (next to Add keywords): **Search Console** lists searches that showed the website (impressions, clicks, average position, from the latest live or imported data) and that no keyword or article of the website has yet, most impressions first; **Google suggestions** finds Google's “related searches” and “People also ask” for a keyword you type or pick from the queue (one Serper search per Find; needs `SERPER_API_KEY` in `.env`). Tick ideas and **Add to queue**: they go through Add keywords (duplicates left out, writer detected); ones already in the queue or written are marked;
  - **coming back** from an article (its “← Workflow / Calendar” or the browser's Back) shows the same website, search, filter, page and scroll position; the Workflow page also opens the website you looked at last. Article Queue and Article History keep their filters, page and scroll position the same way;
  - **newest first** by default (the keyword added last on top); **View → Order → Queue order** shows the order the articles are written in (remembered);
  - **pages** of 10–50 keywords (“Results per page”, “Page 1 of N”; the size is remembered), a **search**, a **Filter** by status, and **View** to hide columns;
  - the **keyword** opens its article page in the app (`/articles/<id>`) once an article was started for it; a keyword without an article yet stays plain text;
  - one line per keyword; Google's answer is shortened to one line with its times in Pakistan time — the arrow at its end shows the whole message;
  - **Links** are small buttons: live post, Search Console screenshot, inspect in Search Console;
  - with keywords selected: Retry, Force continue, Request indexing, **Check indexing**, **Move to day** and Delete, and under **More** the writer, To top, Skip, Restore, Mark requested and Mark indexed;
  - **Check indexing** searches Google now, with the same search as the daily check (Serper: `site:` + the post's address, one search per keyword, at most 50 per click; needs `SERPER_API_KEY` in `.env`). A post Google shows becomes **indexed** and a waiting indexing request is cancelled; a post not found yet says so on its line, and the automatic requests and searches go on as planned. The message sums it up (e.g. “2 on Google, 1 not in Google search yet”);
  - **Move to day** (e.g. select all → Tomorrow): the selected keywords take that day's free slots in queue order, and the window shows every new slot before anything changes. When the day has too few free slots, the rest go to the next day(s).
    - A post already scheduled in WordPress gets its new time in WordPress through the usual scheduling path (publishing permission, read back). A post WordPress publishes within 10 minutes is left as it is.
    - A keyword not started yet keeps its new slot and starts within the write-ahead time before it.
    - Published keywords are not moved, and your move does not count as one of the automatic moves.

  Slots, writer and the rest: Set publishing slots as `h:mm AM/PM` in **Pakistan time** (Asia/Karachi; daylight-saving-safe for the website's own clock), optional weekdays, how many hours ahead to start writing and how many articles may wait at once. Each keyword gets its own slot (two articles never share one); an article that is not ready by its slot moves to the next free slot, and stops after the retry limit with the reason. **Category:** a workflow keyword has no category of its own, so ChatGPT chooses one of the website's synchronized categories for each article (Celebrity and Tigram), offering “Uncategorized” only when the website has no other category; when ChatGPT names no existing category, the website's default is used. The category is never changed once the WordPress draft exists. A Tigram article from Single Article or Bulk without a category is chosen the same way; a category you choose is kept.
- **Publishing stays off** until you switch it on for a website and type the acknowledgement (Websites → the website → Publishing permission). Without it, workflow articles stay **verified drafts**; once their slot passes they are marked “draft kept (publish yourself)”. With it, the verified draft is **scheduled** in WordPress for its slot (never published early), read back to confirm, and checked again after the slot. A post you trash or change in WordPress is left alone.
  - **The check after the slot** first looks at the post as visitors see it, without signing in: a post WordPress published is marked published at once. If it is not published yet, the app starts WordPress's own scheduler (wp-cron.php) as a visit does and looks again. Only when WordPress still has not published it does the app sign in, to publish it as scheduled (its date kept).
  - **An ended WordPress sign-in** never leaves work stuck: every WordPress job (drafts, scheduling, the check after the slot, content refreshes) signs in again with the saved password and goes on. The website then shows that it was signed out. Without a saved password, or when WordPress needs a CAPTCHA or a code, the keyword says so: use **Log in** on the website page, and the work goes on by itself.
  - A scheduling try that fails is made again within 10 minutes.
- **Indexing**: with “Request indexing after publishing” on, about 35 seconds after a verified publish Automation Chrome opens the post in Search Console's **URL Inspection** and clicks **Request indexing**, as you do by hand.
  - How: it opens the property's Search Console page, types the post's URL into **“Inspect any URL in …”**, presses Enter, checks that the result shows that URL, then clicks **REQUEST INDEXING** and waits for Google's live test. If the box does not work, it opens Google's own inspection link instead (needs the Search Console key).
  - Sign in to Google once in Automation Chrome with the account that owns the property.
  - Search Console allows only a few requests a day; the rest are made the next day.
  - What Google answered is shown on the keyword. A sign-in page or a Google check is left to you and asked again an hour later (no request was made then).
  - **One request per article per day** (owner rule). This also applies to your own **Request indexing**, to **Request now**, and to a retry after an error. Such a request waits until a day after the last one, and the keyword says when.
  - **Is it on Google?** 24 hours after the request, Google search is asked through the search API (Serper: `site:` + the post's address; needs `SERPER_API_KEY` in `.env`). Search Console is not asked.
    - Found → **Indexed** (“Google: found in Google search …”).
    - Not found → indexing is requested again **48 hours after the last request** (so a day after the search), and searched again 24 hours after that request. Your own **Request indexing** and **Request now** still only wait for the one-a-day rule.
    - After 14 days without it, requests and searches stop.
    - Each search uses one Serper credit. Without the key, nothing is searched and the keyword says what to add.
  - **Is Automation Chrome signed in?** The Workflow and Automation Chrome pages have an **Indexing in Search Console** panel:
    - it shows whether Google is signed in there and what was requested or waits;
    - **Sign in to Google in Automation Chrome** opens Google's sign-in there (you type the password yourself);
    - **Request now** makes the waiting requests at once.
  - **Request indexing on the keyword queue:** select published keywords and click **Request indexing**. Automation Chrome makes the request now, also when the workflow switch was off or an earlier request was answered. An indexed keyword is left out. **Mark requested** and **Mark indexed** only record what you did yourself in Search Console.
  - **Proof:** after each request, a screenshot of Search Console as Automation Chrome saw it (“Indexing requested …”) is saved with the article. It is linked as **Search Console screenshot** in the keyword queue, and the latest one is shown in the panel; a click opens it over the page (not in a new tab), with **Download** and **Close** (or Esc). Since 3.4.8, Google's answer is in the screenshot also when its tab was in the background (where its dialog had not finished opening), and Google's icons no longer show as words such as “keyboard_arrow_down” (the copy cannot carry their font; they are left out).
  - Extension 3.4.0 asks Chrome for the `pageCapture` permission for this: it saves a copy of the page, which works even in a background tab or a minimized window. The copy is deleted once the screenshot is made.
- **Publishing Calendar** (sidebar, under Workflow): reserved and free slots of every workflow, two weeks at a time, in Pakistan time — seven days per row, each slot coloured by its state (the legend is above), free slots as one dashed line, today outlined; a click opens the article (or the queue for a free slot).

## Search Performance and Content Refresh

- **Search Performance** (sidebar → Productivity → Search Performance) shows only data you export from Google Search Console:
  1. In Search Console open **Performance → Search results**, choose the date range (optionally **Compare**), then **Export → Download CSV**.
  2. Upload the zip, or its CSV files.

  What you see:
  - The website needs its Search Console property first (website page → Settings tab, e.g. `sc-domain:example.com`). Until then the page says **NOT CONNECTED**; with a property but no import it says **NO VERIFIED DATA**.
  - **Live data** (service-account key on this page): the property is checked against the properties the key can use. A website added in Search Console as a URL prefix (`https://example.com/`) is found even when `sc-domain:example.com` was entered; the property in use is saved and shown. **Test connection** lists what the key can use.
  - Imports are checked: pages of another property, a search type other than Web, a missing period (no Dates.csv and no dates entered) and the same export twice are refused.
  - The page shows 7/28/90-day totals with how many days have data, and the change only when both periods are complete. Days are Search Console days (Pacific Time), as exported.
  - It also shows top pages and queries (linked to your articles), declining pages (from a Compare export or an earlier report of the same length), and published articles without impressions. Pages missing from a 1,000-row export are not counted.
  - **Indexing**: requests are counted separately from indexing you confirmed yourself and from pages actually seen in search (impressions).
  - Every table exports to CSV; an import can be removed.
- **Content Refresh** (Editorial Tools → Content Refresh) lists verified articles that need a refresh, with the evidence:
  - when an article is listed:
    - a past year in the title or a heading, or “as of 2024” / “Stand: 2024” in the text (ordinary dates such as birth years never count);
    - a dead link (HTTP 404/410; a missing domain only when other links answered, so a dropped internet connection is not mistaken for dead links);
    - a high-impact fact a source now contradicts (Research Evidence);
    - falling clicks or no impressions in imported Search Console data.

    Age alone never lists an article; it only raises the priority.
  - when it runs: each website is evaluated once a day (read-only); **Evaluate now** runs it for one website.
  - **Propose a revision** starts from the article's current text: dead links are removed (their words stay) and the passages to update are named. Edit the HTML, save, then **Approve**.
  - The worker updates the **same WordPress post**:
    - only its content is sent; status, date, slug and URL stay, and the read-back confirms it;
    - drafts are updated directly;
    - a live post needs **Allow approved updates to live posts** on the website's Publishing permission card, and you must type `UPDATE LIVE POST`;
    - if the post was edited in WordPress since the app saved it, nothing is changed (**conflict**). **Start from the WordPress version** makes that text the article's text and proposes again.
  - The article in the app changes only after WordPress confirmed the update. **Roll back** proposes the previous text through the same approval.

## Update old posts to the latest

**Update to Latest** (Editorial Tools → Update to Latest) brings published posts up to date with ChatGPT, also posts the app did not write.

1. **Read the posts from WordPress.** Choose the website, which posts (not changed for 12, 6 or 24 months, or all published posts) and optionally a category, then **Read posts**.
   - Only reads: nothing in WordPress changes. Up to 5,000 posts, oldest change first.
   - Posts the app wrote are linked to their article.
2. **Find the posts to update.** The list has:
   - **state buttons** with counts: All posts, Not updated yet, In progress, Ready for your approval, Updated, Nothing outdated, Needs attention, Rejected or undone;
   - **filters**: search (title or address; accents don't matter, so `dorthe` finds “Dörthe”), Not changed for (3, 6, 12 months or 2 years), Category, Published year, Length (under 600, 600–1,500, over 1,500 words) and Written by (the app or not). Each choice shows how many posts it has. Every filter that is on shows as a chip with **×**; **Clear all filters** removes them all;
   - **sorting**: **Sort by**, or click a column (Post, Published, Last changed, Words, Update); click it again to turn the order round;
   - pages with **Results per page**.

   The filters and the order stay in the page's address, so they are still there after opening an update and going back, or after a reload.
3. **Update to latest.** Tick posts (up to 50 at a time) and press **Update selected**, or **Update to latest** on one post.
   - ChatGPT gets the whole article in a new chat, with the prompt **Shared — Update a post to the latest information** (Prompt Manager; you can change it). It checks the facts on the web, updates what has changed (ages, numbers, dates, FAQ answers, tables) and lists its changes and sources.
   - Only the text goes to ChatGPT. Images, embeds, shortcodes, styled and nested blocks stay exactly as they are; links and bold or italic text keep their place.
   - The **“Also read” lines** (the link to the previous article at the end, and a related article in the middle) are never given to ChatGPT. They come back exactly as they were, and the one at the end stays the post's last line, also when ChatGPT adds a section.
4. **The links are brought up to date.** Every link of the post is opened:
   - a page that **moved** within its website gets its new address;
   - a **dead** page (“not found”, removed, or a website that no longer exists) gets the newer page ChatGPT found for it, when that page passes the same check as new articles' links (allowed site, about the linked words); otherwise its words stay as plain text. A page of your own website that only changed its address keeps its link, with the new address;
   - a link that **could not be checked** (blocked, too slow, no internet) stays exactly as it is: nothing is removed on a guess;
   - ChatGPT may also give a newer page for an outdated source and **up to 2 new source links** on words of the updated article. Each one is opened and checked; only what passes is used. New source links follow **Settings → SEO → External links** and **Max external links**;
   - **1 or 2 new internal links**: published posts of the same website that the article already mentions (for example by a person's name), on those words as the article writes them, each opened first. Never the post itself, a post it already links, or the post in its “Also read” line. Set the number (0, 1 or 2) in **Settings → SEO → Update to Latest: new internal links per post**; Internal links off means none.

   The update page's **Links** card lists every link: new links, new addresses, removed dead links, the “Also read” lines kept, links that could not be checked, and ChatGPT's proposals that failed the check, each with the reason. When the text is still up to date but links change, the update is ready with only the link changes.
5. **The app checks the answer.** An update is stopped when it drops a kept part (image, embed, shortcode), is much shorter or longer, loses headings, is in another language, stuffs the keyword, has chatbot remarks, or puts a future year in the title or meta description. Links ChatGPT left out (not the ones fixed on purpose), missing sources and a new year in the title with almost no changed text are shown as warnings.
6. **Compare and approve.** The update page shows what changed (replaced or removed, new or changed, or the whole text side by side), the title and meta description, ChatGPT's changes and sources, and the checks. **Approve and update**, or **Reject**.
   - A live post needs **Allow approved updates to live posts** on the website's Publishing permission card, and you must type `UPDATE LIVE POST`.
   - The **same WordPress post** is updated: its content, and the title when it changed. Status, date, slug and URL stay. The meta description goes to Rank Math when Rank Math is active on the website.
   - If the post was edited in WordPress after it was read, nothing is changed (**conflict**): **Try again** reads it again.
   - When the website has a Search Console property, indexing of the updated page is requested.
7. **Undo** puts back the text, title and meta description from before the update (only when the post was not edited since).

Nothing is updated without your approval, and nothing runs on a schedule.

## Plugins

- **Websites → Plugins** (owner request 2026-12-27) installs a plugin from its link, on one website or many, and activates it.
- **The link:** a wordpress.org plugin page, the plugin's name (e.g. `rank-math`), or a direct link to the plugin's ZIP file (Dropbox and Google Drive share links work too).
- **Check** first:
  - a ZIP is downloaded and must be a WordPress plugin: not a theme, no files leaving its folder, at most 64 MB;
  - you see its name, version, author, what WordPress and PHP it needs, and its SHA-256;
  - every website then gets exactly that file (kept in `data\plugins`).
- **Choose the websites** and press **Install on N websites**. Each website uses its own WordPress login:
  - wordpress.org plugins go through WordPress's plugin API (WordPress downloads them itself);
  - ZIPs go through WordPress's own **Upload Plugin** page;
  - WordPress's plugin list confirms the plugin and version, then it is activated (switch off **Activate after installing** to only install).
- **Already installed:** the plugin is left as it is (and activated if asked). With **Replace an installed copy**, a ZIP replaces it through WordPress's “Replace current with uploaded”. wordpress.org plugins are updated by WordPress's own Updates screen.
- **Installs** lists each website's result:
  - *active*;
  - *installed*, with the reason when activation failed;
  - *failed*, with WordPress's own message.
  - **Retry** (or **Retry failed installs**) after fixing the cause, e.g. after logging in.
  - Needs an account allowed to install plugins (an administrator); a website with `DISALLOW_FILE_MODS` cannot get plugins this way.
- Every install is in the audit log (link, file SHA-256, websites, result).

## Productivity, websites and recovery

- **Productivity** (sidebar) counts only verified drafts: an article counts once, when its WordPress draft was read back and verified. The post ID is kept as proof, and retries never count twice. The page shows:
  - the last 15/60/120 minutes;
  - the 14-day trend (Pakistan days);
  - totals by website, writer and campaign;
  - the slowest stages (p50/p90, retries, failures);
  - ChatGPT limits and time in backoff;
  - review and paused articles, quality-gate results, and the top reasons articles stopped;
  - alerts (worker stopped, queue stall, high error rate, ChatGPT backoff);
  - CSV exports.

  **Target vs actual** checks the last two consecutive hours against 6 verified drafts each:
  - **PASS** or **FAIL**;
  - **claim suspended** when ChatGPT limits, logins/checks or a stopped worker interfered;
  - **no work to measure** when nothing was queued.

  The capacity figure is an estimate from measured medians and is labelled as one.
- **2-hour benchmark**: run your live test with real ChatGPT and WordPress sessions, then `npm run benchmark:report -- <start time, e.g. 2026-10-15T09:00:00Z>`. It prints and saves (in `data\reports\`):
  - the verified articles of each hour with their WordPress posts;
  - stage timings and retries;
  - stopped articles and versions;
  - the PASS / FAIL / suspended verdict.

  It starts no work.
- **Website Control** (sidebar, under Websites): summary tiles on top (websites, needing attention, may publish, queued or running, waiting for review), then one card per website with its health problem in one line, the articles by state (review and failed open the queue), and Pause / Priority / Max in progress at the bottom. **Copy settings** opens a window. Each card shows:
  - its language, time zone, session, measured health and categories;
  - its editor, internal-link line, image template, prompt overrides, writer rules and Rank Math setting;
  - its workflow, Search Console property, publishing permission and article counts.

  Actions:
  - **Pause/Resume**, **Priority** and **Max in progress** (0 = no limit) per site; audited.
  - **Check all sessions** queues one session test per site.
  - **Copy safe settings** copies overrides, writer rules, the Rank Math target, the image design (without the source's logo and fixed photos), and — only between sites of the same language — the internal-link line and prompt overrides. URLs, profiles, categories, publishing permission and the Search Console property are never copied.
- **Recovery Center**: open incidents can be resumed from their saved checkpoint or retried. Articles running with no update for 30+ minutes have **Resume from <stage>** (finished stages are not repeated).
- **SEO brief** (article → SEO tab): each article gets a suggested search intent and a brief, which you can edit. It contains the sections to cover, title/meta guidance, the FAQ focus and the keyword guideline.
  - Intents: biography, family/relationship, net worth estimate, explainer, comparison, how-to.
  - The brief is added to the writing prompt (LONG_ARTICLE / ARTICLE). To place it yourself, put `{{seo_brief}}` in the prompt; to turn it off, Settings → SEO → “Add the SEO brief to writing prompts”.
  - An informational check shows which sections the article covers as headings. It never changes the SEO score and never makes the app add text.

## Data folder

| Path | Contents |
| --- | --- |
| `app.db` | SQLite database (WAL mode) |
| `credentials\` | Encrypted WordPress sign-ins and the help assistant's Gemini key, each with its own random key file — **never share** |
| `cache\` | Caches of the database tool (safe to delete while the app is closed) |
| `profiles\<site>` | Per-site WordPress browser profiles — **treat like passwords** |
| `chatgpt-chrome\` | The dedicated Automation Chrome profile for ChatGPT |
| `media\`, `screenshots\`, `logs\` | Generated images, failure screenshots, logs |
| `backups\` | Database (+ optional media) backups |
| `site-icons\` | The websites' icons (a cache, safe to delete; not in backups) |
| `worker.lock` | Single-worker ownership lock (PID + heartbeat). A lock left behind when the computer restarted or the app was ended is taken over by itself: the worker checks the process, since Windows soon gives the same PID to another program |
