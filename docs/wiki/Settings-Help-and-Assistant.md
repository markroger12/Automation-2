# Settings, Help and the Assistant

## Settings

One menu on the left, one section at a time:

- **This app:** **General** (the look, **New UI | Legacy**, and **App updates**), **Help assistant** and **ChatGPT connection**.
- **Articles:** the defaults every article starts with: **Workflow & throughput** (speed, quiet hours, review before WordPress, retries), **Content**, **SEO, links & images**, **Browser** (ChatGPT tabs and timing), **Notifications** and **Advanced**. Website pages can override content, SEO and workflow values for their own articles.
- **Find a setting** finds any setting by a word and opens it, marked for a moment.
- Each setting is one row: what it does on the left, its switch or box on the right. Changes in several sections are saved together with **Save changes** (or **Ctrl+S**); a dot in the menu marks unsaved changes, and leaving the page asks first.
- Links such as `/settings#app-updates`, `#assistant` or `#workflow` open their section.

![Settings](images/settings.webp)

**App updates** says calmly when a check was cut off because the PC went to sleep or the internet dropped, with the time of the next try. The app tries again by itself within minutes, and right after the PC wakes up.
## Help / Setup

Every part of the app explained in short steps, from installing to everyday use.

![Help / Setup](images/help.webp)

## The help assistant (Ask)

**Ask** in the top bar (also Ctrl+K → *Ask the help assistant*) answers questions about the app in English — whatever language you ask in — using the app's current state: why an article stopped, how to add a website, and so on.

![The help assistant](images/ask.webp)

- Set it up once: get a free key at [aistudio.google.com](https://aistudio.google.com/app/apikey) and paste it in **Settings → Help assistant → Save**.
- The key is stored encrypted. Each question sends only a short, secret-free status of the app (shown under *What the assistant sees*) — never a password, key, cookie, prompt or article text.
- The assistant only explains; it cannot change a setting or start work.

## Automation Chrome

A dedicated, visible Chrome profile with the Blog Automation Studio extension and your own sign-ins — no API keys, no hidden automation, no CAPTCHA solving. The desktop app normally runs ChatGPT and Search Console in its own tabs; Automation Chrome takes ChatGPT's prompts when you untick **File → Run ChatGPT prompts in this app**, and is also used for Google sign-ins that Google refuses inside an app.

![Automation Chrome](images/automation-chrome.webp)
