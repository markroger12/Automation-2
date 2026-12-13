# Workflow and Calendar

## Workflow

A **keyword queue per website** that writes one article per publishing slot. It saves verified drafts and, only where you allowed publishing, schedules them for their slot.

![Workflow](images/workflow.webp)

- **Add keywords** — paste keywords; the preview gives each one a writer (Celebrity, Celebrity 2, Tigram or *Choose later*). Person keywords wait for your choice.
- **Settings** — publishing slots (`h:mm AM/PM`, Pakistan time), weekdays, how many hours ahead to start writing, the writer for keywords without one, and **Request indexing after publishing**.
- **Keyword ideas** — searches from Search Console that have no article yet, and Google's related searches.
- **The keyword queue** — search, **Filter** by status, **View** to hide columns, pages of 10–50. With keywords selected: **Retry**, **Force continue**, **Request indexing**, **Check indexing**, **Move to day** and **Delete**, and under **More** the writer, To top, Skip, Restore, Mark requested and Mark indexed.

### Publishing

**Publishing stays off** until you switch it on for a website and type the acknowledgement (Websites → the website → Publishing). Without it, workflow articles stay verified **drafts**. With it, the verified draft is **scheduled** in WordPress for its slot — never published early — and checked after the slot.

### Indexing

- With **Request indexing after publishing** on, the app opens the post in Search Console's URL Inspection and clicks **Request indexing**, as you would — at most one request per article per day — and saves a screenshot as proof.
- 24 hours later Google search is asked whether the post is there (Serper search API, with your `SERPER_API_KEY`). Not found → indexing is requested again 48 hours after the last request.
- **Check indexing** on selected keywords searches Google now, at most 50 per click.

## Publishing Calendar

Reserved and free slots of every workflow, two weeks at a time, in Pakistan time: seven days per row, each slot coloured by its state, free slots as a dashed line, today outlined. A click opens the article (or the queue for a free slot).

![Publishing Calendar](images/calendar.webp)
