# Writers and Prompts

## The built-in writers

- **Celebrity Article Writer** — six prompts in one ChatGPT chat: titles, research, long article, final article, FAQs and the Quick Bio table.
- **Celebrity 2 Article Writer** — your own celebrity prompt: one answer gives the whole article (SEO title, meta description, slug, introduction, the Family Profile table, sections with sources, conclusion and five FAQs). The title step is the Celebrity writer's.
- **Five celebrity writers with their own analysis** — **Celebrity Insight**, **Celebrity Story**, **Celebrity Editor**, **Celebrity Cloud** and **Celebrity Sixposts**. They combine the Celebrity writer's method (research, then an edit) with the Celebrity 2 format (SEO lines, Family Profile table, sections, conclusion, five FAQs). Titles and photos are the Celebrity writer's; the category is always Celebrity.
  - **What they add:** ChatGPT does not only repeat what it finds. Every section ends with its own analysis: what the facts mean, how they connect, what others get wrong. Each writer also adds one analysis section. Analysis interprets the facts; it never adds facts (no invented dates, numbers, quotes or private details).
  - **Celebrity Insight Writer:** 1. research notes (a source for every fact, open questions, what other pages get wrong, angles for analysis, reader questions); 2. the article answers readers' questions, facts first, then analysis, with an **Our Analysis** section.
  - **Celebrity Story Writer:** 1. a dated timeline with a source per event and the turning points; 2. the life told in chapters, each turning point explained, with a **What … Story Tells Us** section.
  - **Celebrity Editor Writer:** 1. a complete researched draft; 2. a senior editor's pass checks each fact against the sources, removes what it cannot confirm, fills gaps and adds analysis and an **Our Take** section.
  - **Celebrity Cloud Writer** (short name **Cloud**): 1. a question cloud: what readers search about the person (also the related searches you give), 12–20 questions in topics, each answer with a source and marked confirmed, single source, not public or false; 2. an answer-first article: one section per topic, each opening with the direct answer, then the details and the analysis, with a **What We Don't Know** section (what no reliable source answers and which rumors are false — never a guess).
  - **Celebrity Sixposts Writer** (short name **Sixposts**): 1. the six most important verified things to know about the person, each with sources and why it matters; 2. six numbered sections (“1. …” to “6. …”), each the fact, the details and why it matters, with a **The Bigger Picture** section. When fewer than six things are reliably documented it writes fewer (at least three), never filler.
  - A research answer that is too short or names no sources is asked again; a missing analysis section is shown as a note.
- **Tigram Article Writer** — general topics, one article prompt, generated images.
- **Safe Bio Writer** — for celebrities' relatives and lesser-known people, built after the research on Google's 2025–2026 updates:
  - **Research first:** ChatGPT searches the web (each research prompt opens a new chat and is sent as it is; the prompt asks ChatGPT to search, the app does not choose the **Web search** tool) and returns a fact sheet with a source for every fact and a WRITE / SHORT / SKIP verdict. An answer without a search is asked again by itself.
  - **The app keeps only reliably sourced facts:** no bio or net-worth sites, two sources (or a primary one) for birth, family, death and money facts.
  - **It stops before writing** for a child (never written), a private person, an unclear identity, a thin subject (fewer than 3 reliable websites), nothing new to say, no sourced fact at all (never written), or a person already on another of your websites. Except for a child or no sourced fact, **Approve despite review reasons…** with your reason writes it anyway; **Retry** researches again.
  - **Titles** only promise confirmed facts; the article uses only the checked facts and ends with a **Sources** list; no keyword counts, no forced FAQ or table.
  - **A fact check in a new chat** removes unsupported sentences; an unverified birth, family, death or money claim keeps the draft from being published automatically.
  - **Photos** only from Wikimedia Commons or your uploads.

![Writers](images/writers.webp)

## Your own writers (no code)

**Writers → New writer**: give it a name and choose where it starts (Celebrity 2, Celebrity, Tigram, an empty person or general writer, or a copy of one of yours). On its page:

![A custom writer](images/writer-detail.webp)

- **Basics** — about a person (photos, a facts table, family-claim checks) or any topic (generated images).
- **Title step** — the app's title step, your own title prompt, or none.
- **Article prompt** — with buttons for `{{keyword}}`, `{{selected_title}}`, `{{secondary_keywords}}`, `{{word_range}}`, `{{faq_count}}` …, a preview, and every saved version kept.
- **Answer rules** — words, FAQs, conclusion, SEO lines, no lists, and the facts table for person writers.
- **Category**, **Photos & links**, **Photo prompts** and **Keywords** (phrases that send a keyword to this writer).
- **Test** — paste one ChatGPT answer and see what the article would get, or why it would be asked again. Nothing is sent anywhere.
- **Make active** when the checklist on the side is complete: the writer is then offered in Single Article, Workflow, Bulk Campaigns and website routing rules.
- **Export / Import** moves writers to another PC or keeps a backup (no passwords, keys, websites or articles in the file).

## Prompt Manager

Every prompt the writers send, grouped by writer and step, with variables, a live preview, versions and the prompts that were actually sent. Your edits are versioned and never overwritten by app updates.

![Prompt Manager](images/prompts.webp)
