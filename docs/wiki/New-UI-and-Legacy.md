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

### Small animations

The New UI moves a little, like a Mac app: pages ease in, menus and windows fade in, buttons give when pressed, cards lift under the mouse, the Article Queue's highlight slides between All, Running, Needs You and Drafts, changing numbers slide in, the article panel eases in, and light and dark mode cross-fade. Every animation is short and only moves or fades things. Turning off **Animation effects** in Windows (Settings → Accessibility → Visual effects) turns them all off. Legacy has none of them.

## Legacy

The look the app always had — unchanged.

![Article Queue in the Legacy look](images/queue-legacy-light.webp)

![An article in the Legacy look](images/article-overview-legacy-light.webp)

The desktop app's tab bar in the Legacy look:

![The tab bar in the Legacy look](images/tab-bar-legacy-light.webp)

## Good to know

- Every page, button and setting is in the same place in both looks; only the drawing changes. The one exception is the Article Queue, which the New UI shows as the board above.
- The app starts in **Legacy** until you choose **New UI**.
- The window keeps Windows' own minimise, maximise and close buttons in both.
- In both looks a click answers at once: the side menu marks the page being opened, and a thin blue line at the top shows a page that takes longer than a moment.
