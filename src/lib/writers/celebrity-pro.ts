/**
 * The celebrity writers that combine the Celebrity writer's research and editing steps with Celebrity 2's
 * one-answer article format, and add ChatGPT's own analysis to the researched facts (owner request 2026-12-26:
 * “combine Celebrity and Celebrity 2 into 2–4 celebrity writers with different methods; ChatGPT should not only use
 * what Google says but add its own analysis; make strong writers” — “make 3”).
 *
 *  - Celebrity Insight Writer: research notes first, then an analysis-led article.
 *  - Celebrity Story Writer: a dated timeline first, then a narrative feature told in chapters.
 *  - Celebrity Editor Writer: a researched draft, then a senior editor's pass that checks, fills gaps and adds analysis.
 *  - Celebrity Cloud Writer (owner request 2026-12-31, “add one more writer named Cloud”): a question cloud of what
 *    readers search, each answer sourced or marked not public, then an answer-first article.
 *  - Celebrity Sixposts Writer (owner request 2026-12-31, “one more named sixposts”): the six key things to know, then
 *    an article of six numbered sections.
 *
 * Client-safe and import-free (used by domain.ts and the writer rules without a dependency loop).
 */
export const CELEBRITY_PRO_KEYS = ['celebrity-insight-writer', 'celebrity-story-writer', 'celebrity-editor-writer', 'celebrity-cloud-writer', 'celebrity-sixposts-writer'] as const;
export type CelebrityProKey = (typeof CELEBRITY_PRO_KEYS)[number];

export const isCelebrityPro = (key: string | null | undefined): key is CelebrityProKey => Boolean(key) && (CELEBRITY_PRO_KEYS as readonly string[]).includes(key!);

/** The whole article in Celebrity 2's format: SEO lines, Family Profile table, sections, conclusion, five FAQs. */
export const writesCelebrity2Format = (key: string | null | undefined) => key === 'celebrity2-writer' || isCelebrityPro(key);
