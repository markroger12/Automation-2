# Writing Articles

## Single Article

**Single Article** writes one article: choose the writer, type the keyword (secondary keywords and an example title are optional), choose the website, then **Generate Article**. **Preview Prompts** shows exactly what will be sent to ChatGPT.

![Single Article](images/single-article.webp)

- **Writers:** Celebrity, Celebrity 2, Tigram, or one of [your own writers](Writers-and-Prompts).
- A celebrity article always goes into the website's **Celebrity** category; Tigram articles keep the category you choose, or ChatGPT picks one.

## Article Queue

The **Article Queue** shows what is running and what waits for you, live. Filter by state (Queued, Running, Review / approval, Paused, Drafts, Failed, Cancelled), website and writer, search by keyword, and use **Retry**, **Cancel** or the bin on each row — or select several rows for the same actions.

In the **New UI** the queue is a board (below): **All | Running | Needs You | Drafts**, four cards, the list with each article's step (“Images 8 / 17”), and a panel on the right with the chosen article's photo, numbers and every step with its time. Click an article to see it there, double-click to open it. In **Legacy** it is the list as before. More on [New UI and Legacy](New-UI-and-Legacy).

![Article Queue in the New UI](images/queue.webp)

- Each row shows the article's step, a progress bar and when it was updated (Legacy also shows the worker / ChatGPT tab).
- **Needs You** (New UI) lists everything waiting for you: approvals, reviews, a sign-in or pause, and failed articles.
- A stopped article says why and what to do next (for example *Check Logs for details, then Retry*).
- Coming back from an article keeps your filters, page and scroll position.
- **Regenerate step…** (select several rows): choose one step, for example *Fact check*, *Images* or *Article*, and it runs again for every selected article, with the steps that depend on it, as **Regenerate** does on the article page. The window says how many of the selected articles have reached that step; the others are skipped, with the reason in the message. Earlier results stay in each article's history.

## Article History

**Article History** keeps every article, with filters (website, writer, dates), its category, SEO score, Rank Math score and WordPress post. **Export CSV** downloads the list.

![Article History](images/history.webp)

## What happens to an article

1. **Pre-check** and the **duplicate pre-check** (the same keyword on the same website pauses before any ChatGPT work).
2. **Titles** and title approval, **research**, the **article**, FAQs and the facts table (depending on the writer).
3. **Links** (every link is opened and checked), **internal links**, **images**.
4. **Assembly**, the **SEO check** and the **quality gate**.
5. The **WordPress draft** — saved, read back and verified — and **Rank Math**.

See [The Article Page](The-Article-Page) for every step and tab.
