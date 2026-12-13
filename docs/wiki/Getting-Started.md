# Getting Started

## 1. Install

1. Download **Blog-Automation-Studio-Setup-&lt;version&gt;.exe** from the [Releases page](https://github.com/markroger12/Automation-2/releases/latest).
2. Run it. It asks where to install: the default (your user's `AppData\Local\Programs`) needs no administrator rights; another folder such as `C:\Program Files` works too. It adds a desktop and a Start-menu shortcut and starts the app.
3. The installer is not code-signed, so Windows SmartScreen may say *unknown publisher*: choose **More info → Run anyway**.

You need Windows 10 or 11 (64-bit), a ChatGPT account and a WordPress website with a user that can write posts. Nothing else: no Node.js, no Chrome extension, no command window.

## 2. Choose the data folder

On the first start the app asks for its **data folder** — where your articles, settings and sign-ins live:

- **Choose my data folder…** keeps using an existing one (for example `F:\claude\Automation-2\data`).
- **Start with a new data folder** starts fresh.

## 3. Follow the setup checklist

The **Overview** shows a **Finish setting up** card until the needed steps are done; the full list is under **Logs / Diagnostics → Setup checklist**. Each step ticks itself off as soon as it really works.

![The Setup checklist](images/setup.webp)

| Step | Where |
| --- | --- |
| 1. Connect ChatGPT | The **ChatGPT** tab at the top (Ctrl+2): sign in with your email and password. |
| 2. Add your WordPress website | **Websites → Add website**: the address, user name and password. The app signs in by itself. |
| 3. Write your first article | **Single Article**: a keyword, the website and the writer, then **Generate**. |
| Optional: check the settings | **Settings**: ChatGPT tabs, article slots, review before WordPress, quiet hours, notifications. |
| Optional: Search Console | The **Search Console** tab (Ctrl+3): sign in to Google once, for indexing requests. |
| Optional: help assistant | **Settings → Help assistant**: paste a free Gemini API key from [aistudio.google.com](https://aistudio.google.com/app/apikey). |

## 4. The Overview

The Overview shows everything at a glance: the article counts (queued, running, review, paused, drafts, failed), the recent work and the system health (worker, ChatGPT, WordPress sessions).

![The Overview](images/overview.webp)

## Next

- [Write your first article](Writing-Articles)
- [Add more websites](Websites)
- [Plan a week of articles with the Workflow](Workflow-and-Calendar)
