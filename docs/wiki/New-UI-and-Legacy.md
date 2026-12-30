# New UI and Legacy

The whole app has two looks. Switch with **New UI | Legacy** at the bottom of the side menu, or in **Settings → Look**. The choice is remembered, and light and dark mode (the moon and sun button under the menu) work in both.

## New UI

A look like a macOS app: a light grey side menu with blue icons, a white page under a translucent title bar, rounded cards with a soft shadow, blue main buttons, striped tables, rounded fields with a blue focus ring and thin scroll bars. The desktop app's tab bar follows it.

![Article Queue in the New UI](images/queue.webp)

In dark mode:

![Article Queue in the New UI, dark mode](images/queue-new-dark.webp)

### The Article Queue board

In the New UI the Article Queue is laid out like a Mac app (from the owner's design):

- **Toolbar:** live counts, **All | Running | Needs You | Drafts**, a search, the filter button (other states, website, writer, sort) and **+** for a new article.
- **Four cards:** Running (and ChatGPT tabs busy), Needs you (and what kind), Drafts today (and their average time), Indexed this week (with Search Console). Click a card to show those articles. They count what the list shows: with a website chosen, that website only (the side menu's number is for all websites, and an empty tab says how many are on other websites, with **Show all websites**).
- **The list:** each article's website, writer, step (“Images 8 / 17”) with a bar, and status with a coloured dot. Click to see it on the right, double-click or Enter to open it, arrow keys to move. Tick articles for Approve, Retry, Regenerate step, Cancel or Delete.
- **The panel:** photo, title, words, SEO / Rank Math, photos, time so far, **What to do** when it waits for you, and every step with its time (a step still to come shows its usual time on this computer). **Retry / Resume / Cancel** and **Open Article** at the bottom. On a narrow window it opens over the list.
- **The side menu** shows how many articles need you on **Article Queue**, your websites with their article counts (click one to see only its articles), and ChatGPT · Search Console · Worker with a coloured dot.

![An article in the New UI, dark mode](images/article-overview-new-dark.webp)

### Every page in the New UI

The owner asked for every page in the style of the mockup (2026-12-30). It comes page by page; Legacy keeps every page as it was.

- **Every page:** a slim top bar with the page title and one line under it (live counts where the page has them, else what the page does; click it or the ⓘ to read it all), the page's buttons on the right. It stays in place while you scroll (on a narrow window it scrolls away).
- **Overview:** cards for Running, Needs you, Drafts and Websites; Recent work as the queue's list; System health beside it; your websites below.

![Overview in the New UI](images/overview-new.webp)

- **Article History:** the Article Queue's board for every article ever made: **All | Drafts | Needs You | Failed**, four cards, newest first with a Created column, **Created from / to** in the filter button, and a download button that exports the articles shown as CSV. It keeps its own filters, apart from the Article Queue's.

![Article History in the New UI, dark mode](images/history-new-dark.webp)

- **Bulk Campaigns:** tabs **All | Active | Needs You | Finished**, a search, four cards and the campaigns as a list; the chosen campaign on the right with its articles by state and **Open campaign**, **Pause / Resume**, **Export CSV**.
- **A campaign:** its name, details and buttons in the bar, four cards (Drafts, Running, Needs you, Failed) that filter the lines, then the lines as before.
- **Keywords:** tabs **All | Celebrity | Tigram**, a search, filters, **Suggest** and **Add keywords** (both open in a window); four cards; the library as a list; the chosen keyword on the right, where one click sets its language or type.

![Keywords in the New UI](images/keywords-new.webp)

- **Websites:** tabs **All | Signed in | Needs login | Paused**, a search, four cards and the websites as a list; the chosen website on the right with its sign-in, facts and articles by state.
- **A website:** its sections (Session, Health, Settings, Writer rules, Publishing) are the bar's tabs; the Session section starts with four cards (Articles, Drafts, Needs you, Health).
- **Website Control:** tabs **All | Needs attention | Paused**, four cards and the websites as a list; the chosen website on the right with everything about it and its controls (pause, priority, how many at once).
- **Plugins:** four cards count the installs by result.
- **Writers:** tabs **All | Your writers | Built-in**, four cards and every writer in one list; the chosen writer on the right with what it does and its steps. A writer's own page has the slim bar with its buttons.

![Website Control in the New UI](images/website-control-new.webp)

- **Workflow:** four cards (**Workflow** On or Off with the next slot, **Waiting**, **Written**, **Failed**); a card shows only those keywords, the Workflow card opens its settings.
- **Publishing Calendar:** the two-week arrows, **Today**, the website and **Free slots** in the bar; four cards (**Coming up**, **Free slots**, **Done**, **Failed**).
- **Search Performance:** the website in the bar; with data, four cards for the last 28 days (**Clicks**, **Impressions**, **CTR**, **Average position**).
- **Content Refresh:** **Needs attention | Applied | Dismissed | Resolved** in the bar; four cards by reason (dead links, outdated year, facts changed, search traffic) that narrow the list.
- **Update to Latest:** the website and **Read posts** in the bar; four cards (**Not updated yet**, **In progress**, **Ready for you**, **Updated**).
- **Editorial Tools:** four cards for what waits for you in each tool; Humanizer, Plagiarism Evidence, Research Evidence and Duplicate Review each have their own line.

![Workflow in the New UI](images/workflow-new.webp)

- **An article:** the line shows its state with a dot, writer, website, language, progress and WordPress draft, and follows the article live.
- **Logs:** level tabs in the bar and four cards for the last 24 hours. **Logs / Diagnostics:** cards for the worker, the ChatGPT extension, the jobs and the recent errors. **Recovery Center:** cards that jump to open incidents, slow articles, expired leases and backups.
- **Productivity, Setup checklist, Prompt Manager:** a line with their numbers. **Image Templates, Automation Chrome, Settings, Help:** the slim bar with what the page does.

Every page now has the New UI layout.

### Small animations

The New UI moves a little, like a Mac app: pages ease in, menus and windows fade in, buttons give when pressed, cards lift under the mouse, the Article Queue's highlight slides between All, Running, Needs You and Drafts, changing numbers slide in, the article panel eases in, and light and dark mode cross-fade. Every animation is short and only moves or fades things. Turning off **Animation effects** in Windows (Settings → Accessibility → Visual effects) turns them all off. Legacy has none of them.

## Legacy

The look the app always had — unchanged.

![Article Queue in the Legacy look](images/queue-legacy-light.webp)

![An article in the Legacy look](images/article-overview-legacy-light.webp)

The desktop app's tab bar in the Legacy look:

![The tab bar in the Legacy look](images/tab-bar-legacy-light.webp)

## Good to know

- Every page, button and setting is in the same place in both looks; only the drawing changes. The exceptions are the pages the New UI lays out as shown above (Article Queue, Article History, Overview, Bulk Campaigns, a campaign, Keywords, Websites, a website, Website Control, Plugins, Writers, a writer, Workflow, Publishing Calendar, Search Performance, Content Refresh, Update to Latest, Editorial Tools, Logs, Logs / Diagnostics, Recovery Center).
- The app starts in **Legacy** until you choose **New UI**.
- The window keeps Windows' own minimise, maximise and close buttons in both.
- In both looks a click answers at once: the side menu marks the page being opened, and a thin blue line at the top shows a page that takes longer than a moment.
