# Bulk Campaigns

Write many articles at once: up to 1,000 keywords per campaign.

![Bulk Campaigns](images/campaigns.webp)

## A new campaign

**Bulk Campaigns → New campaign**: paste keywords — one per line, `keyword | secondary1, secondary2 | example title`, or CSV / tab-separated columns from a spreadsheet — or load a file. Choose the website and the writer (or the automatic Smart Router), then **Preview**.

![New campaign](images/campaign-new.webp)

The preview checks every line **before anything is created**:

- the writer (the Smart Router picks Tigram for clear topics; for person keywords and unclear ones you choose);
- the website and the category;
- exact and near duplicates within the campaign, existing articles and already-published posts.

Fix lines in the preview, then **Create campaign**: one article is queued per ready line, and nothing is ever duplicated, even after a restart. **Campaigns never publish.**

Your keyword sheet can be pasted as it is: **Primary Keyword**, **Secondary Keywords**, **Title**, **Related Details** (the details are kept as the line's notes).

## Keywords (your keyword library)

**Keywords** (left menu, under Articles) keeps every keyword:
- the ones you used before, fetched from your articles, campaigns and workflows by themselves;
- the ones you add: paste your sheet (Primary Keyword, Secondary Keywords, Title, Related Details) or load a CSV/TXT file. A keyword already there gets the new title and details, and its secondary keywords are merged.

The list shows each keyword with its title, related details, secondary keywords and **the websites it is used on**. Choose a website to see what is **not used there** yet. **Remove from library** hides a keyword for good (paste it again to bring it back); articles are not changed.

**Language and type:** every keyword is English or German, Celebrity or Tigram. Suggestions are only in the website's language and of the chosen type (Celebrity, Tigram or Both). Only **confirmed** keywords are suggested: confirmed by you (when you paste, a Language/Writer column, or **Set as**), by the keyword's own articles, or by ChatGPT, which checks every guessed keyword in batches of 100. What ChatGPT cannot tell is marked **unsure** and waits for you.

**A German website makes a keyword German:** a keyword used on a German website is always German, even when its words are English or ChatGPT said English. It is never listed under English or suggested for an English website, and **Set as: English** leaves it German (the message says so). Its type can still be changed.

**Suggest from Keywords** (in Bulk Campaigns, Single Article, Workflow → Add keywords and on the Keywords page): choose how many, and the app picks that many at random from the keywords **not used on that website** — not an article there (a cancelled one does not count), not in its workflow, not waiting in a campaign, not a published post. **Shuffle again** picks others; untick the ones you do not want, then **Add**. A keyword written on a website is never suggested for it again; other websites can still get it.

## The campaign page

The campaign's progress (drafts, running, queued, review, paused, failed), and every line with its writer, state, article and SEO score. **Pause**, **Cancel**, **Export CSV** and **Delete** are at the top; select lines for Retry, priority, writer, category and **Write anyway**.

![A campaign](images/campaign-detail.webp)

### A line marked “duplicate?”

A line with the same or a very similar keyword as another line, an existing article or a published post waits for you. When it is really a different article (for example “Anna McEnroe” next to “Ava McEnroe”), press **Write anyway** under its reason — or select several lines and press **Write anyway** in the bar above the table. It is then queued as its own article.
