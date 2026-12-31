/**
 * Shipped default prompts (Appendix A and B). These are seeded ONCE into
 * PromptTemplate. On upgrade a stored prompt is replaced only when its content
 * still exactly equals a previously shipped default (tracked by hash in
 * `previousHashes`), so owner edits are never silently overwritten.
 *
 * Client-safe: no Node imports.
 */
import { CELEBRITY2_ARTICLE_PROMPT } from './celebrity2-writer/prompt';
import { SAFE_ARTICLE_PROMPT, SAFE_FACT_CHECK_PROMPT, SAFE_RESEARCH_PROMPT, SAFE_TITLES_PROMPT } from './safe-bio-writer/prompts';
import { CLOUD_ARTICLE_PROMPT, CLOUD_QUESTIONS_PROMPT, EDITOR_DRAFT_PROMPT, EDITOR_EDIT_PROMPT, INSIGHT_ARTICLE_PROMPT, INSIGHT_RESEARCH_PROMPT, SIXPOSTS_ARTICLE_PROMPT, SIXPOSTS_RESEARCH_PROMPT, STORY_ARTICLE_PROMPT, STORY_TIMELINE_PROMPT } from './celebrity-pro/prompts';

export interface PromptVariableDoc {
  name: string;
  description: string;
  /** Rendering fails (and nothing is sent) when a required variable is empty. */
  required: boolean;
  /** Where the value comes from; downstream values are unavailable in previews. */
  source: 'input' | 'settings' | 'stage';
}

export interface PromptDefault {
  moduleKey: 'celebrity-writer' | 'celebrity2-writer' | 'celebrity-insight-writer' | 'celebrity-story-writer' | 'celebrity-editor-writer' | 'celebrity-cloud-writer' | 'celebrity-sixposts-writer' | 'tigram-writer' | 'safe-bio-writer' | 'shared';
  stageKey: string;
  name: string;
  description: string;
  version: number;
  content: string;
  variables: PromptVariableDoc[];
  /** Image prompts are exempt from the automatic language instruction. */
  kind: 'text' | 'image' | 'vision';
  /** sha256 hashes of earlier shipped versions (for safe upgrades). */
  previousHashes: string[];
}

const v = (name: string, description: string, required: boolean, source: PromptVariableDoc['source']): PromptVariableDoc => ({
  name,
  description,
  required,
  source,
});

const KEYWORD = v('keyword', 'Primary keyword exactly as entered', true, 'input');
const LANGUAGE = v('language', 'Article language (English or German)', true, 'input');
const COUNTRY = v('country', 'Target country / audience', true, 'input');
const SECONDARY = v('secondary_keywords', 'Secondary keywords, comma-separated (optional)', false, 'input');
const EXAMPLE_TITLE = v('example_title', 'Example article title — guidance only (optional)', false, 'input');

export const PROMPT_DEFAULTS: PromptDefault[] = [
  {
    moduleKey: 'celebrity-writer',
    stageKey: 'TITLES',
    name: 'Celebrity — Titles',
    description: 'Several credible SEO titles plus a parseable "Recommended Title:" line.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, EXAMPLE_TITLE, COUNTRY, LANGUAGE],
    content: `Generate several credible, reader-focused, SEO-friendly blog titles for:

Primary keyword: "{{keyword}}"
{{#if example_title}}Reference title for direction only: "{{example_title}}"{{/if}}
Audience: {{country}}; language: {{language}}.

Use the primary keyword naturally where it helps. Avoid exaggerated, spammy, clickbait and formulaic AI-sounding titles. Make the subject and reader benefit clear. Offer distinct angles instead of minor rephrasings. Do not assert private details or relationships as facts in a title unless they are supported.

Return 6–10 numbered title options, followed by a final line in exactly this format:

Recommended Title: <best title>`,
  },
  {
    moduleKey: 'celebrity-writer',
    stageKey: 'RESEARCH',
    name: 'Celebrity — Research',
    description: 'Organized, source-aware research notes; not the article.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, v('selected_title', 'Approved article title', true, 'stage'), LANGUAGE, COUNTRY],
    content: `Research the person or subject associated with "{{keyword}}" for an article titled "{{selected_title}}". Collect only information you can responsibly support. Focus on identity; known dates and places; early life; education; public family/relationship details; career chronology; notable roles/projects; awards; public statements; and genuinely relevant recent developments.

Separate reliable established facts from disputed claims, estimates, rumors and unavailable details. Do not guess birth dates, children, partners, height, net worth, income, or private contact information. For net worth, explain when published numbers are unofficial estimates. Prefer primary sources and reputable reporting. When citing a source, include a real checkable URL and date if known; never fabricate a citation.

Produce organized research notes detailed enough to support a substantial article, including brief notes on uncertain facts and source conflicts. Do not write the article yet. Language: {{language}}. Country/audience: {{country}}.`,
  },
  {
    moduleKey: 'celebrity-writer',
    stageKey: 'LONG_ARTICLE',
    name: 'Celebrity — Long article',
    description: '1,500–2,000 word biography draft with H2/H3 headings; no FAQ or Quick Bio yet.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [
      v('selected_title', 'Approved article title', true, 'stage'),
      KEYWORD,
      SECONDARY,
      COUNTRY,
      LANGUAGE,
      v('min_keyword_occurrences', 'Advisory minimum keyword occurrences', true, 'settings'),
      v('max_keyword_occurrences', 'Advisory maximum keyword occurrences', true, 'settings'),
    ],
    content: `Write a substantial biography article of approximately 1,500–2,000 words using the established research already gathered in this conversation.

Title: "{{selected_title}}"
Primary keyword: "{{keyword}}"
{{#if secondary_keywords}}Secondary terms to use only where natural: {{secondary_keywords}}{{/if}}
Audience: {{country}}; language: {{language}}.

Use a concise, informative opening and logical H2/H3 Markdown headings (## and ###). Write ordinary prose in paragraphs of roughly 3–5 varied sentences; no bullet-point or numbered-list body sections. Include a coherent conclusion. Bold only occasional genuinely important names, works or milestones. Avoid repetitive phrases, exaggerated claims and fabricated information. Preserve meaningful uncertainty, distinguish unofficial estimates and attribute potentially disputed claims.

Use the focus keyword naturally; the {{min_keyword_occurrences}}–{{max_keyword_occurrences}} target is advisory, never justification for keyword stuffing. Do not add FAQs or a Quick Bio yet. Output only the article body; no commentary, title heading, reference list made of invented URLs or self-evaluation.`,
  },
  {
    moduleKey: 'celebrity-writer',
    stageKey: 'FINAL_ARTICLE',
    name: 'Celebrity — Final article',
    description: 'Polish and shorten to the configured maximum while preserving verified facts.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('max_words', 'Maximum final word count', true, 'settings'), KEYWORD, LANGUAGE],
    content: `Edit the previous long article into a finished magazine-quality article of no more than {{max_words}} words. Keep the same verified factual substance, names, dates, quantities, direct quotes and meaningful uncertainty. Remove repetition, awkward phrasing, filler, weak transitions and formulaic AI-sounding language. Maintain useful ## H2 and ### H3 headings and natural paragraphs. Keep the introduction concise, retain a logical conclusion, and use "{{keyword}}" naturally near the opening and in a relevant heading only where helpful.

Do not add FAQs, a Quick Bio, a second title, unsupported claims, invented quotations, bullet lists, commentary or sources you did not verify. Output the complete final article only in {{language}}.`,
  },
  {
    moduleKey: 'celebrity-writer',
    stageKey: 'FAQS',
    name: 'Celebrity — FAQs',
    description: 'Exactly the configured number of QUESTION/ANSWER pairs.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, v('faq_count', 'Number of FAQs (default 5)', true, 'settings'), LANGUAGE],
    content: `For the completed biography about "{{keyword}}", write exactly {{faq_count}} realistic search-based questions with concise, factual answers in {{language}}. Use facts established in the research; do not guess private information or turn uncertainty into certainty.

Output only repeated pairs in this format:

QUESTION: <question ending in ?>
ANSWER: <one short useful answer>

Do not include an introduction, conclusion or extra commentary.`,
  },
  {
    moduleKey: 'celebrity-writer',
    stageKey: 'QUICK_BIO',
    name: 'Celebrity — Quick Bio',
    description: 'Two-column Attribute | Details HTML table with ~11–13 supported rows.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, v('bio_rows_range', 'Row range, e.g. 11–13', true, 'settings'), LANGUAGE],
    content: `For the biography about "{{keyword}}", create a clean HTML Quick Bio table containing approximately {{bio_rows_range}} useful rows supported by the research. Use exactly two columns: Attribute and Details. Candidate fields: Full Name, Known As, Profession, Date of Birth, Age, Birthplace, Nationality, Education, Public Relationship Status, Career, Known For, Famous Works, Social Media, Height and Estimated Net Worth. Omit irrelevant fields rather than inventing values; for an important unavailable field, write "Not publicly confirmed" or the natural German equivalent.

Use valid HTML only: <table>, <thead>, <tbody>, <tr>, <th> and <td>. First row headers are Attribute and Details. No CSS, scripts, Markdown fences, citations of invented sources or surrounding commentary. Language: {{language}}.`,
  },
  {
    moduleKey: 'celebrity-writer',
    stageKey: 'PHOTO_CHECK',
    name: 'Celebrity — Photo check',
    description: 'Asks ChatGPT which photos carry a watermark or are another site\'s collage, and for alt text (owner\'s earlier tool). Never identifies people.',
    version: 2,
    kind: 'vision',
    // v1 only said “a collage made from multiple images”: a designed thumbnail (a photo with a circle around one person,
    // owner report) was not called a collage. v2 is the earlier tool's wording plus shapes drawn over people.
    previousHashes: ['ba797c3cb90409610c6ee7f4f7ae205f4bfda14d1f2092049e5f6b9742252044'],
    variables: [v('photo_count', 'Number of attached candidate images', true, 'stage'), KEYWORD],
    content: `I am writing an article about "{{keyword}}". I attached {{photo_count}} photos from an image search, numbered 1 to {{photo_count}} in the order they are attached.

For every photo, write one line in exactly this format:
<number>: watermark=<yes or no> | collage=<yes or no> | alt=<alt text>

watermark=yes when the photo has a watermark, a website name or web address, a channel or photo agency logo, or large text written over the picture. Text that belongs to the scene itself (a sign, the backdrop at an event, a shirt print) does not count.
collage=yes when the picture is not one plain photo but several photos put together or a designed thumbnail: side by side, split by a line, in frames or a grid, a photo inside another photo, or circles, arrows, shapes, borders or boxes drawn around or over people.
alt: at most 12 words describing what is visible: the place, the occasion, what the people wear or do. Do not name anyone and do not guess who the people are; the name is added separately.

Write nothing else.`,
  },
  {
    moduleKey: 'celebrity-writer',
    stageKey: 'IMAGE_SEARCH',
    name: 'Celebrity — Image search',
    description: 'Asks ChatGPT to search the web and show a picture gallery of the person; the extension saves the pictures (owner\'s earlier tool).',
    version: 2,
    kind: 'image',
    // v1 asked for “at least 10 recent” photos: ChatGPT answered with text only for people with few or old photos (owner report).
    previousHashes: ['0caa5c7a1b90ab21ace8afbd041703ccefd6e2dd647cc51feac2c6157525bbb0'],
    variables: [v('person_name', 'The person: the Quick Bio full name, otherwise the keyword', true, 'stage')],
    content: `Search the web for real photos of {{person_name}} and show them as an image gallery.

Show as many different, high-quality photos as you can find (up to 10) in which {{person_name}} is clearly visible, for example portraits, red carpet, event or archival photos. Older photos are fine when there are no recent ones, and so are photos of {{person_name}} together with a well-known partner or family member.
No drawings, no AI-made pictures, no memes, no collages and no screenshots of articles.
Do not write an article; one short caption line is enough.`,
  },
  {
    moduleKey: 'celebrity2-writer',
    stageKey: 'ARTICLE',
    name: 'Celebrity 2 — Article',
    description: 'Your own one-prompt celebrity article: SEO title, meta description, URL slug, introduction, direct answer, Family Profile table, sourced sections, conclusion and five FAQs.',
    // v2 (owner report): “Family Profile” is asked for as an H2 heading (it was a bold line).
    version: 2,
    kind: 'text',
    previousHashes: ['870eff1cd3416a9b86d091d9bc0770bffa41c1dd4fd1c7942949052f5dc5725b'],
    variables: [
      v('selected_title', 'The approved title from the title step (kept exactly)', true, 'stage'),
      KEYWORD,
      SECONDARY,
      v('language_variant', 'Article language: “US English”, or “German” on German websites', true, 'input'),
    ],
    content: CELEBRITY2_ARTICLE_PROMPT,
  },
  // Celebrity Insight / Story / Editor (owner request 2026-12-26; Cloud and Sixposts below, 2026-12-31): Celebrity's research-and-edit method with Celebrity 2's
  // format, and ChatGPT's own analysis in every section (interpretation, never new facts). Titles: the Celebrity writer's.
  {
    moduleKey: 'celebrity-insight-writer',
    stageKey: 'RESEARCH',
    name: 'Celebrity Insight — Research',
    description: 'Research only: verified facts with sources, disputed claims, what is not public, what other pages get wrong, angles for analysis and reader questions.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, v('selected_title', 'The approved title', true, 'stage'), v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input')],
    content: INSIGHT_RESEARCH_PROMPT,
  },
  {
    moduleKey: 'celebrity-insight-writer',
    stageKey: 'ARTICLE',
    name: 'Celebrity Insight — Article with analysis',
    description: 'The whole article from the research notes: facts first, then analysis in every section, an “Our Analysis” section, Family Profile table and five FAQs.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('selected_title', 'The approved title', true, 'stage'), KEYWORD, SECONDARY, v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input'), COUNTRY, v('research_notes', 'The research notes from the research step', true, 'stage')],
    content: INSIGHT_ARTICLE_PROMPT,
  },
  {
    moduleKey: 'celebrity-story-writer',
    stageKey: 'TIMELINE',
    name: 'Celebrity Story — Timeline research',
    description: 'Research only: a dated timeline with a source per event, turning points, key people, quotes, gaps and the arc of the story.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, v('selected_title', 'The approved title', true, 'stage'), v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input')],
    content: STORY_TIMELINE_PROMPT,
  },
  {
    moduleKey: 'celebrity-story-writer',
    stageKey: 'ARTICLE',
    name: 'Celebrity Story — Story article',
    description: 'A narrative feature in life chapters from the timeline: each turning point explained, a “What the story tells us” section, Family Profile table and five FAQs.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('selected_title', 'The approved title', true, 'stage'), KEYWORD, SECONDARY, v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input'), COUNTRY, v('timeline', 'The timeline from the timeline research step', true, 'stage')],
    content: STORY_ARTICLE_PROMPT,
  },
  {
    moduleKey: 'celebrity-editor-writer',
    stageKey: 'DRAFT',
    name: 'Celebrity Editor — Draft',
    description: 'A complete researched first draft in the Celebrity 2 format, for the editor’s pass.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('selected_title', 'The approved title', true, 'stage'), KEYWORD, SECONDARY, v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input'), COUNTRY],
    content: EDITOR_DRAFT_PROMPT,
  },
  {
    moduleKey: 'celebrity-editor-writer',
    stageKey: 'EDIT',
    name: 'Celebrity Editor — Editor’s pass',
    description: 'The senior editor checks the draft’s facts against sources, fills gaps, adds analysis and an “Our Take” section, and cuts filler. The final article.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('selected_title', 'The approved title', true, 'stage'), KEYWORD, SECONDARY, v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input'), COUNTRY, v('draft', 'The draft from the draft step', true, 'stage')],
    content: EDITOR_EDIT_PROMPT,
  },
  // Celebrity Cloud and Sixposts (owner request 2026-12-31: “add one more writer named Cloud”, “one more named
  // sixposts”; celebrity articles, designed by the app). Same frame and format as Insight / Story / Editor.
  {
    moduleKey: 'celebrity-cloud-writer',
    stageKey: 'QUESTIONS',
    name: 'Celebrity Cloud — Question cloud',
    description: 'Research only: the search intent and the related searches, 12–20 reader questions in topics with a sourced answer each (confirmed, single source, not public or false), rumors, latest news and the order of topics.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, SECONDARY, v('selected_title', 'The approved title', true, 'stage'), v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input')],
    content: CLOUD_QUESTIONS_PROMPT,
  },
  {
    moduleKey: 'celebrity-cloud-writer',
    stageKey: 'ARTICLE',
    name: 'Celebrity Cloud — Answer-first article',
    description: 'One section per topic of the question cloud, each opening with the direct answer, then sourced detail and analysis; a “What We Don’t Know” section, Family Profile table and five FAQs.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('selected_title', 'The approved title', true, 'stage'), KEYWORD, SECONDARY, v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input'), COUNTRY, v('question_cloud', 'The question cloud from the question cloud step', true, 'stage')],
    content: CLOUD_ARTICLE_PROMPT,
  },
  {
    moduleKey: 'celebrity-sixposts-writer',
    stageKey: 'SIX_THINGS',
    name: 'Celebrity Sixposts — Six key things',
    description: 'Research only: the six most important verified things to know (each a headline, sourced details and why it matters), what was left out, what is not public and the thread that connects them.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, SECONDARY, v('selected_title', 'The approved title', true, 'stage'), v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input')],
    content: SIXPOSTS_RESEARCH_PROMPT,
  },
  {
    moduleKey: 'celebrity-sixposts-writer',
    stageKey: 'ARTICLE',
    name: 'Celebrity Sixposts — Six-part article',
    description: 'Six numbered sections from the research (fewer when fewer are documented), each the fact, the sourced details and why it matters; a “The Bigger Picture” section, Family Profile table and five FAQs.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('selected_title', 'The approved title', true, 'stage'), KEYWORD, SECONDARY, v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input'), COUNTRY, v('six_things', 'The six key things from the research step', true, 'stage')],
    content: SIXPOSTS_ARTICLE_PROMPT,
  },
  // Safe Bio Writer (owner request 2026-12-20): research with sources → titles → article from the fact sheet → fact check.
  {
    moduleKey: 'safe-bio-writer',
    stageKey: 'RESEARCH_DOSSIER',
    name: 'Safe Bio — Research with sources',
    description: 'Research only, in a new ChatGPT chat: a fact sheet with a source for every fact, what is not documented, conflicts, errors other sites repeat, privacy flags, a WRITE / SHORT / SKIP verdict and how many searches were run, as one JSON block.',
    // v2 (owner report 2026-12-29): ChatGPT answered “the six web searches were not completed”; it now says how many
    // searches it ran, and answers with none when it cannot search instead of a SKIP verdict.
    version: 2,
    kind: 'text',
    previousHashes: ['48796bd7549c62134e08c1bdcefc4899dcc1aa5efe9ee9708f549c800401887c'],
    variables: [KEYWORD, SECONDARY, EXAMPLE_TITLE, v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input'), COUNTRY],
    content: SAFE_RESEARCH_PROMPT,
  },
  {
    moduleKey: 'safe-bio-writer',
    stageKey: 'TITLES',
    name: 'Safe Bio — Titles',
    description: 'Title options from the checked facts only; then a “Recommended Title:” line. Titles promising unconfirmed facts are dropped by the app.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, EXAMPLE_TITLE, COUNTRY, v('dossier', 'The checked fact sheet (JSON) from the research step', true, 'stage')],
    content: SAFE_TITLES_PROMPT,
  },
  {
    moduleKey: 'safe-bio-writer',
    stageKey: 'ARTICLE',
    name: 'Safe Bio — Article',
    description: 'The article from the checked fact sheet only: SEO lines, the answer first, unique facts and attributed quotes, optional facts table and up to 3 FAQs, a sources list.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [
      v('selected_title', 'The approved title', true, 'stage'),
      KEYWORD,
      v('language_variant', 'Website language: “US English”, or “German” on German websites', true, 'input'),
      COUNTRY,
      v('dossier', 'The checked fact sheet (JSON) from the research step', true, 'stage'),
      v('facts_heading', 'Heading of the optional facts table (“Facts at a Glance” / “Steckbrief”)', true, 'settings'),
      v('faq_heading', 'Heading of the optional FAQs', true, 'settings'),
      v('sources_heading', 'Heading of the sources list (“Sources” / “Quellen”)', true, 'settings'),
    ],
    content: SAFE_ARTICLE_PROMPT,
  },
  {
    moduleKey: 'safe-bio-writer',
    stageKey: 'FACT_CHECK',
    name: 'Safe Bio — Fact check',
    description: 'In a new chat: every sentence checked against the fact sheet and its sources; unsupported ones removed, nothing added; a JSON report at the end.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('dossier', 'The checked fact sheet (JSON) from the research step', true, 'stage'), v('article', 'The article from the ARTICLE step, with its SEO lines', true, 'stage')],
    content: SAFE_FACT_CHECK_PROMPT,
  },
  {
    moduleKey: 'tigram-writer',
    stageKey: 'ARTICLE',
    name: 'Tigram — Article',
    description: 'General SEO article starting with SEO TITLE / META DESCRIPTION / URL SLUG lines.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [COUNTRY, LANGUAGE, KEYWORD, SECONDARY, v('word_range', 'Target word range, e.g. 1500-2200', true, 'settings'), v('faq_count', 'Number of H3 FAQ questions (default 7)', true, 'settings')],
    content: `Write a well-researched, helpful, original, reader-friendly SEO article for a {{country}} audience in {{language}}.

Primary keyword: "{{keyword}}"
{{#if secondary_keywords}}Secondary keywords (use only where natural): {{secondary_keywords}}{{/if}}
Word target: {{word_range}}.

Start with exactly these three machine-readable lines:

SEO TITLE: <clear title under 60 characters with the primary keyword where possible>
META DESCRIPTION: <specific description between 100 and 150 characters>
URL SLUG: <clear lower-case words separated by hyphens>

Then deliver the full article as Markdown, without a redundant title heading or introductory chatbot commentary. Start with an interesting, direct introduction of approximately 100–150 words that uses the primary keyword naturally in the first 100 words. Follow with a direct-answer paragraph of around 40–60 words where that format matches reader intent. Use 5–7 substantial ## H2 sections; add ### H3 headings only when useful. Include one practical step-by-step explanation and one meaningful comparison/pros-cons table if the topic lends itself to them. Include a ## Frequently Asked Questions section with {{faq_count}} specific ### H3 questions and brief answers. End with ## Conclusion and a relevant, non-salesy next step.

Keep paragraphs easy to follow and varied in length. Distinguish verified facts from estimates, opinions, unsupported product claims and current information you cannot confirm. Do not pretend to have tested software or products unless the research actually provides that evidence. No fabricated statistics, links, release dates, quotations or testimonials. No empty filler sections. The primary goal is to solve the reader's question, not to game a plugin score.`,
  },
  {
    moduleKey: 'tigram-writer',
    stageKey: 'CATEGORY',
    name: 'Tigram — Category',
    description: 'Pick exactly one existing synchronized WordPress category.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, v('categories', 'Synchronized category names, one per line', true, 'stage')],
    content: `Select exactly one suitable WordPress category for the article about "{{keyword}}" from this list:

{{categories}}

Choose only a category literally present in the list. Output a single line:

CATEGORY: <exact category name>`,
  },
  {
    moduleKey: 'tigram-writer',
    stageKey: 'IMAGE_PLAN',
    name: 'Tigram — Image plan',
    description: 'Plans the featured image (with a short title text written on it) and two simple flat body images, with alt texts (owner\'s earlier tool).',
    version: 2,
    kind: 'text',
    previousHashes: [],
    // Owner request: optional, so an own image-plan prompt without them saves without warnings.
    variables: [{ ...KEYWORD, required: false }, v('image_title', 'Short title for the featured picture: the article title before “:” or “–”, at most ~45 characters', false, 'stage')],
    content: `Plan 3 images for this article about "{{keyword}}". Do not create the images yet.

Image 1 — FEATURED IMAGE (blog header), landscape.
It shows this short title text, spelled exactly: "{{image_title}}".
Large, bold, easy to read text in the middle, with empty space above and below it (the top and bottom edges will be cropped to 16:9).
Clean, modern background that fits the topic, strong contrast, no logos, no watermark, no other words.

Image 2 — BODY IMAGE, landscape. A simple flat illustration of the main topic of the article.
Image 3 — BODY IMAGE, landscape. A simple flat illustration of another key part of the article (for example the step-by-step part or the comparison).

Body image style (images 2 and 3): minimal flat illustration, soft colours, plain light background, lots of empty space, only a few simple objects, NO text, letters or numbers at all, no logos, no faces.

Answer only with these six lines and nothing else:
IMAGE 1 PROMPT: <complete prompt for image 1, including the title text and style>
IMAGE 1 ALT: <alt text, max 120 characters, contains "{{keyword}}">
IMAGE 2 PROMPT: <complete prompt for image 2, including the style>
IMAGE 2 ALT: <alt text, max 120 characters>
IMAGE 3 PROMPT: <complete prompt for image 3, including the style>
IMAGE 3 ALT: <alt text, max 120 characters>`,
  },
  {
    moduleKey: 'tigram-writer',
    stageKey: 'IMAGE_GENERATION',
    name: 'Tigram — Image generation',
    description: 'Sent once per planned image: ChatGPT creates the picture; the app adds the website logo and places it (owner\'s earlier tool).',
    version: 2,
    kind: 'image',
    previousHashes: [],
    variables: [v('image_brief', 'The complete prompt for this image from the image plan', true, 'stage')],
    content: `Create this image now, landscape (wide) format:

{{image_brief}}

Only create the image — no text answer is needed.`,
  },
  {
    moduleKey: 'shared',
    stageKey: 'EXTERNAL_LINKS',
    name: 'Shared — External links',
    description: 'Up to N "LINK: phrase | URL" candidates; every link is verified locally before insertion.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [v('link_count', 'Number of candidates to request', true, 'settings'), v('wikipedia_site', 'Wikipedia for the article language', true, 'settings'), KEYWORD, v('final_article', 'Current article body', true, 'stage')],
    content: `Review the article below and propose up to {{link_count}} genuinely useful outbound references. Each anchor must appear **exactly** in the supplied article body. Prefer independently checkable official sites, educational institutions, recognized publications, relevant IMDb entries and {{wikipedia_site}} where appropriate. Do not link the primary focus keyword "{{keyword}}" itself, a social media profile, unrelated store, gossip aggregator or unverified net-worth site. Avoid more than two proposed anchors from the same paragraph.

Verify the destination's subject and URL if you have browsing available. If you cannot check a URL, do not invent it; simply return fewer suggestions. Never rewrite the article.

Return one line per link, with nothing else:

LINK: <exact phrase in the body> | <full verified URL>

Article:

{{final_article}}`,
  },
  {
    moduleKey: 'shared',
    stageKey: 'SEO_CORRECTION',
    name: 'Shared — SEO correction',
    description: 'Bounded, fact-preserving revision for concrete Rank Math / local SEO issues.',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, v('rankmath_issues', 'Concrete issues reported', true, 'stage'), v('max_words', 'Maximum words', true, 'settings'), LANGUAGE, v('final_article', 'Current article', true, 'stage')],
    content: `The WordPress Rank Math panel and local SEO checker reported the following concrete issues for the article about "{{keyword}}":

{{rankmath_issues}}

Revise only what is reasonably correctable in article content while preserving all verified facts, names, dates, quotations, hyperlinks, HTML structure, images, FAQ meaning and headings. Keep the revised article at or below {{max_words}} words. The focus keyword may be placed naturally in the introduction or a relevant heading if absent, but never repeat it artificially. Do not satisfy a plugin check at the expense of accuracy or clarity. Use Markdown ## H2 and ### H3 as in the original. Output only the full revised article in {{language}}.

Article:

{{final_article}}`,
  },
  {
    moduleKey: 'shared',
    stageKey: 'POST_UPDATE',
    name: 'Shared — Update a post to the latest information',
    description:
      'Owner request (2026-11-27): the whole post goes to ChatGPT, which checks it against current sources and updates what is outdated, so the page can rank again without anything Google treats as spam. The answer has a fixed format the app reads (===TITLE=== … ===END===); the app keeps images, embeds and shortcodes ({K1}…) and links ({L1}…{/L1}) itself. v2 (2026-12-05, “update the external links too”): ChatGPT also gives newer pages for outdated external links and up to two new source links (===LINKS===); the app opens and checks each one, and adds the internal links itself.',
    version: 2,
    kind: 'text',
    // v1 (2026-11-27) had no ===LINKS=== part.
    previousHashes: ['879b98214770466954408397f196998ccafb6aa50ebc0641d4d3e886707d4e51'],
    variables: [
      v('today', "Today's date", true, 'stage'),
      LANGUAGE,
      v('title', "The post's current title", true, 'stage'),
      v('focus_keyword', 'Main keyword of the post', true, 'stage'),
      v('published_date', 'First published', true, 'stage'),
      v('modified_date', 'Last updated in WordPress', true, 'stage'),
      v('meta_description', 'Current meta description (when the page has one)', false, 'stage'),
      v('links', "The article's external links with their addresses (L1: https://…), when it has any", false, 'stage'),
      v('article', 'The whole post as Markdown, with the marks', true, 'stage'),
    ],
    content: `You are a senior editor and fact-checker. Update the article below, which is already published on our website, so that it is correct and complete as of today, {{today}}. The aim is that the page deserves to rank again because it is the most accurate and useful page for its topic — not through tricks. Follow Google's helpful-content and spam policies: no invented facts, no keyword stuffing, no date-only "freshness", no padding.

About the page
- Title: {{title}}
- Main keyword (keep it as the page's topic): {{focus_keyword}}
- First published: {{published_date}} — last updated: {{modified_date}}
{{#if meta_description}}- Meta description: {{meta_description}}
{{/if}}- Language: {{language}} — write your whole answer in {{language}}.

What to do
1. Search the web now for the latest reliable information on this topic. Prefer official sources, major news outlets and recognised references, especially anything published after {{modified_date}}.
2. Check every statement that can go out of date: ages, dates and years, numbers and amounts, relationships, children, jobs and titles, current projects, records, rankings, prices, statuses, and events described as upcoming. Correct what is outdated. A person's age must follow from a verified birth date as of {{today}}.
3. Add important new developments since the last update where they belong in the existing sections. If they fit nowhere, add one new section with a clear heading near the end, before the FAQ or the conclusion.
4. Update FAQ answers and table rows (for example a Quick Bio table) that are no longer correct, and answer the questions readers ask about this topic now if a section misses them.
5. Keep everything that is still correct: the structure, the order of sections, the headings (change a heading's wording only when its content changed, for example a year), the search intent and the main keyword. Rewrite a passage only if it is outdated, wrong, or thin and unclear.
6. Never invent facts, numbers, names, quotes or dates. If you cannot verify a newer value, keep the original wording. If a statement is clearly wrong and you cannot find the correct value, remove that statement. Give estimates (such as net worth) only as reported estimates, never as certain figures.
7. Put a newer year in the title only when the article really is updated for that year.
8. Use the main keyword naturally, as before. No filler, no generic introductions, no AI-style phrases ("in today's fast-paced world", "delve", "it is important to note", "in conclusion" as filler).
9. Keep every mark exactly as it is: links are {L1}…{/L1}, bold {b}…{/b}, italic {i}…{/i}; {K1}, {K2}… stand for images, embeds, galleries, ads and other parts of the page. Keep each {K} mark once, unchanged, where it belongs; a {K} mark that stands alone on a line stays alone on its line. Do not write links into the article: put link changes under ===LINKS=== instead.
10. Write the article in Markdown: ## and ### headings as in the original, normal paragraphs, "- " lists, and tables where the original has tables. Do not repeat the title as a heading.
11. Links (under ===LINKS===). {{#if links}}For an external link below whose page is gone, outdated or replaced by a newer official page, give the newer page: "L3 | https://…" (the link's number, then the address). {{/if}}You may also add up to 2 new source links for important facts you updated: "exact words | https://…", where the words appear exactly like that in your updated article (in a paragraph, not in a heading, and not the main keyword). Only addresses you opened yourself and that are about those words; no social media, no shops, no gossip or net-worth sites. The app opens and checks every address and leaves out what fails. Do not link pages of our own website: the app adds the internal links itself.

Answer in exactly this format, with nothing before or after it:

===TITLE===
The post title, updated only if needed
===META_DESCRIPTION===
A meta description of 140–160 characters for the updated page, with the main keyword
===CHANGES===
- One short line for each change: what changed and why
===SOURCES===
- A URL you used — what it confirms
===LINKS===
- L3 | https://newer-page-for-link-3
- exact words from the article | https://source-for-them
(or "- None" when no link needs to change)
===ARTICLE===
The complete updated article in Markdown, from its first paragraph to its end
===END===

If nothing needs to change, return the article as it is and write "- No changes needed" under ===CHANGES===.

{{#if links}}The article's external links (the address behind each {L} mark):
{{links}}

{{/if}}The article:

{{article}}`,
  },
  {
    moduleKey: 'shared',
    stageKey: 'HUMANIZE',
    name: 'Shared — Editorial humanizer',
    description: 'Paragraph-level editorial polish with fact locks (not a detector bypass).',
    version: 1,
    kind: 'text',
    previousHashes: [],
    variables: [KEYWORD, v('problems', 'Issues found by the local editor', false, 'stage'), v('paragraphs', 'Labelled paragraphs [P1]…', true, 'stage')],
    content: `You are a senior magazine editor. Improve the labelled paragraphs below so they read as careful, natural, precise editorial writing. This is an editorial improvement task, not a request to fool AI-detection software.

Non-negotiable constraints:
1. Preserve every factual claim and all existing uncertainty. Do not add facts, examples, quotes, sources, statistics or first-hand experience.
2. Preserve names, dates, numbers, quoted words and the number of occurrences of "{{keyword}}" within each individual paragraph.
3. Preserve every exact link mark {L1}anchor{/L1} and every {b}bold{/b} and {i}italic{/i} span with identical inner text.
4. Keep the language and regional spelling of each paragraph unchanged.
5. Remove empty phrases such as "It is important to note", "It is worth noting", "This highlights" and "In conclusion" when they add nothing.
6. Avoid opening sentences with Additionally, Furthermore, Moreover, Notably, Overall or Ultimately; connect ideas by meaning.
7. Replace inflated words such as delve, pivotal, intricate, meticulous, underscore, showcase, testament, tapestry, realm, vibrant, embark, navigate, leverage, foster, crucial, remarkable, renowned and boasts with plain, accurate language where appropriate.
8. Vary sentence length naturally. Do not insert deliberate errors, slang, awkward fragments or artificial quirks.
9. Prefer commas and full stops over excessive em dashes. Keep each output as one paragraph with roughly the same length as its original (normally within 20%).
10. If a paragraph is already clear, preserve it or make only a very small change. Do not make a guess sound certain.

Specific issues identified by the local editor:
{{#if problems}}{{problems}}{{/if}}{{#unless problems}}None beyond the general rules above.{{/unless}}

Reply with only the edited paragraphs in the same numbered order. Put each original label alone on a line, followed by its single edited paragraph, for example:

[P4]
Edited paragraph text.

No titles, notes, code fences, introductions, explanations or extra paragraphs.

Paragraphs:

{{paragraphs}}`,
  },
];

export function findPromptDefault(moduleKey: string, stageKey: string): PromptDefault | undefined {
  return PROMPT_DEFAULTS.find((p) => p.moduleKey === moduleKey && p.stageKey === stageKey);
}
