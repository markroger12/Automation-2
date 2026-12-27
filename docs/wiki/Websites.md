# Websites

## Websites

Your WordPress websites with their icon, session, language, time zone, categories and article counts. **Add website** asks for the address, the WordPress user name and password; the app signs in by itself.

**Website icons:** each website shows its own icon (favicon) here and wherever the app names the site (Overview, Article Queue, campaigns, the article page and more). The app reads it from the website itself (the WordPress **Site Icon**, or `/favicon.ico`) and checks it again once a week. A site without one shows its initials on a colour of its own, like *Verified Facts* below.

![Websites](images/websites.webp)

## A website's page

Tabs: **Session & categories**, **Health**, **Settings**, **Writer rules** and **Publishing**.

![A website's page](images/website-detail.webp)

- **Session & categories** — the WordPress login (saved encrypted, typed only into the website's own login page), **Test session**, **Refresh session**, **Sync categories** and the categories list.
- **Health** — only measured results: session tests, REST API, the account's permissions, the editor and Rank Math, every draft save and media upload.
- **Settings** — overrides for this website only (content, SEO, internal links, humanizer, Search Console property). **End link** chooses the post in the “Also read” line at the end of each article, with two switches, one or the other: **Previous article** or **Related article (random if none)**. Turning one on turns the other off. There is always a link when the website has a published post.
- **Writer rules** — which writer takes which keywords on this website.
- **Publishing** — publishing stays off until you allow it and type the acknowledgement; **Allow approved updates to live posts** is separate.

A sign-in page with a CAPTCHA or a 2-step code is never handled by the app: it opens a window for you.

## Website Control

Every website at a glance: summary tiles (websites, needing attention, may publish, queued or running, waiting for review), then one card per website with its health, articles by state, and **Pause / Priority / Max in progress**. **Check all sessions** tests every website; **Copy settings** copies safe settings from one website to others.

![Website Control](images/website-control.webp)

## Plugins

**Websites → Plugins** installs a plugin on one website or many at once, and activates it:

1. **Paste the plugin's link** and press **Check**. The link can be:
   - a wordpress.org plugin page (`https://wordpress.org/plugins/rank-math/`) or just the plugin's name (`rank-math`);
   - a direct download link to the plugin's ZIP file (Dropbox and Google Drive share links work too).

   A ZIP is downloaded and checked first: it must be a WordPress plugin, not a theme, and its files may not leave its folder. You see its name, version, author, what WordPress and PHP it needs, and its SHA-256.
2. **Choose the websites** (or **Select all**) and press **Install on N websites**. Each website installs it with its own WordPress login, one after the other:
   - a wordpress.org plugin through WordPress's plugin API (WordPress downloads it itself);
   - a ZIP through WordPress's own **Upload Plugin** page;
   - WordPress's plugin list then confirms the plugin and its version, and it is activated (unless you switched that off).
3. **Installs** shows each website's result: *active*, *installed* (with the reason when WordPress could not activate it), or *failed* with WordPress's own message; **Retry** after fixing (for example after logging in to the website).

An installed plugin is left as it is (and activated if asked). **Replace an installed copy** makes a ZIP replace it (also with an older version) through WordPress's “Replace current with uploaded”. wordpress.org plugins are updated by WordPress's own Updates screen. The signed-in account must be allowed to install plugins (an administrator), and websites with file changes switched off (`DISALLOW_FILE_MODS`) cannot get plugins this way.
