# The Desktop App

Blog Automation Studio is one Windows program: the dashboard, the background worker and ChatGPT all run inside it.

## The tab bar

![The tab bar (New UI)](images/tab-bar-new-light.webp)

- **Dashboard** (Ctrl+1) — every page of the tool.
- **ChatGPT** (Ctrl+2) — your own ChatGPT, signed in with your email and password. When several prompts wait, the app opens more ChatGPT tabs (**ChatGPT 1**, **ChatGPT 2** …), up to **Settings → ChatGPT tabs**; a pulsing dot shows a tab that is working.
- **Search Console** (Ctrl+3) — Google Search Console, for indexing requests. Sign in to Google there once.
- **Chrome** — the Automation Chrome page.
- On the right: status chips for ChatGPT, Search Console and the work, **Restart to update** when a new version is ready, and the version.

In dark mode:

![The tab bar in dark mode](images/tab-bar-new-dark.webp)

A sign-in page, a CAPTCHA or a human check is never done by the app: the article waits, the app shows you the tab, and it goes on after you finish.

## Shortcuts

| Keys | Does |
| --- | --- |
| Ctrl+1 / Ctrl+2 / Ctrl+3 | Dashboard / ChatGPT / Search Console |
| Ctrl+K (or `/`) | Search every page, with quick actions (New article, Add a website, New bulk campaign …) |
| Ctrl+R or F5 | Reload the page shown |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom |
| Alt | The menus: File, Edit, View, Help |

## The top bar of the dashboard

- **Pause** — stops new work at once; running prompts finish and everything else waits. **Settings → Workflow → Quiet hours** does the same every night.
- **Ask** — the help assistant (see [Settings, Help and the Assistant](Settings-Help-and-Assistant)).
- **The bell** — what needs you (worker, ChatGPT, WordPress sign-ins).

## The tray and the taskbar

- Closing the window keeps the app running in the tray, so scheduled work goes on. **Quit** in the tray menu stops it safely.
- The tray icon and the taskbar button show the state: idle, writing (with a progress bar), something needs you (amber) or paused.
- The tray menu has Pause / Resume, the data folder, the log and *Start with Windows*.

## Updates

- The app looks for a new version 30 seconds after it starts and every 6 hours, and downloads it in the background (**Help → Check for updates** looks at once).
- When it is ready, the tab bar shows **Restart to update**. An **Updating** window shows each step: the work stops safely first, the installer shows its progress and opens the new version by itself.
- **Settings → App updates** shows the installed version. Your data folder is never touched by an update.
- If the PC goes to sleep or the internet drops during a check, the card says so in plain words (for example **Update check paused while the PC slept**) with the time of the next try. The app looks again after 1, 2, 5, 15, 30 and then every 60 minutes, and 20 seconds after the PC wakes up.
