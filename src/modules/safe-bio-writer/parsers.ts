import { load } from 'cheerio';
import { cleanModelMarkdown, markdownToHtml } from '@/lib/content/markdown';
import { normalizeText, stripTags, wordCount } from '@/lib/content/text';
import { FAQ_RE } from '@/lib/content/assembly';
import { parseTigramArticle } from '../tigram-writer/parsers';
import { parseQuickBio, type BioRow, type FaqItem } from '../celebrity-writer/parsers';

export interface SafeArticleParse {
  seoTitle: string | null;
  metaDescription: string | null;
  slug: string | null;
  h1: string | null;
  html: string;
  markdown: string;
  bioRows: BioRow[];
  bioHtml: string | null;
  faqs: FaqItem[];
  sources: number;
  words: number;
  /** The answer cannot be used (a fresh prompt is sent). */
  problems: string[];
  warnings: string[];
}

export { SAFE_HEADINGS, safeHeadings } from './dossier';

const SOURCES_RE = /^(?:sources|quellen|references)\b/i;

/** The fact check's report: the last ```json block of its answer, and the answer without it. */
export function splitFactCheck(text: string): { article: string; report: { removed: string[]; corrected: string[]; unresolved: { sentence: string; problem: string; type: string }[] } | null } {
  const blocks = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/gi)];
  const last = blocks[blocks.length - 1];
  if (!last || last.index === undefined) return { article: text, report: null };
  let report: { removed: string[]; corrected: string[]; unresolved: { sentence: string; problem: string; type: string }[] } | null = null;
  try {
    const body = last[1];
    let raw: Record<string, unknown> | null = null;
    for (const repair of [(c: string) => c, (c: string) => c.replace(/,\s*([}\]])/g, '$1'), (c: string) => c.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"')]) {
      try {
        raw = JSON.parse(repair(body)) as Record<string, unknown>;
        break;
      } catch {
        /* try the next repair */
      }
    }
    if (!raw) throw new Error('unreadable report');
    const strings = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : []);
    report = {
      removed: strings(raw.removed),
      corrected: strings(raw.corrected),
      unresolved: (Array.isArray(raw.unresolved) ? raw.unresolved : [])
        .map((u) => u as Record<string, unknown>)
        .map((u) => ({ sentence: String(u.sentence ?? '').trim(), problem: String(u.problem ?? '').trim().toLowerCase(), type: String(u.type ?? 'other').trim().toLowerCase() }))
        .filter((u) => u.sentence),
    };
  } catch {
    report = null;
  }
  return { article: (text.slice(0, last.index) + text.slice(last.index + last[0].length)).trim(), report };
}

/**
 * Parse a Safe Bio Writer article (ARTICLE or FACT_CHECK answer): the SEO lines, the H1, then Markdown. The facts table
 * and the FAQs are optional (at most 3 FAQs is the rule; more is a warning). A sources list is expected.
 */
export function parseSafeArticle(text: string, language: string, title?: string | null): SafeArticleParse {
  const problems: string[] = [];
  const warnings: string[] = [];
  const meta = parseTigramArticle(text, language);
  if (!meta.seoTitle) warnings.push('The answer had no “SEO Title:” line; the approved title is used.');
  if (!meta.metaDescription) warnings.push('The answer had no “Meta Description:” line; one is taken from the introduction.');
  if (!meta.slug) warnings.push('The answer had no “URL Slug:” line; the slug is made from the keyword.');
  const body = meta.body.replace(/```[a-z]*\n([\s\S]*?)\n```/gi, (block, inner: string) => (/^\s*\|.+\|\s*$/m.test(inner) ? inner.trim() : block));
  const h1Line = body
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  const h1 = h1Line && /^#\s+/.test(h1Line) ? h1Line.replace(/^#\s+/, '').replace(/\*\*/g, '').trim() : null;
  const markdown = cleanModelMarkdown(body, { title });
  let html = markdownToHtml(markdown);

  // The optional facts table: rebuilt as the app's clean two-column table; a broken one is left out.
  const $ = load(`<body>${html}</body>`);
  const table = $('table').first();
  let bioRows: BioRow[] = [];
  let bioHtml: string | null = null;
  if (table.length) {
    const parsed = parseQuickBio($.html(table), language, 8);
    const structural = parsed.problems.filter((p) => /columns|No table rows/.test(p));
    if (parsed.rows.length && !structural.length) {
      bioRows = parsed.rows;
      bioHtml = parsed.html;
      table.replaceWith(parsed.html);
    } else {
      warnings.push(`The facts table was malformed and was left out (${structural[0] ?? 'no rows'}).`);
      table.remove();
    }
    html = $('body').html() ?? html;
  }

  const $$ = load(`<body>${html}</body>`);
  const faqs: FaqItem[] = [];
  const faqH2 = $$('h2')
    .toArray()
    .find((e) => FAQ_RE.test($$(e).text().trim()));
  if (faqH2) {
    let n = $$(faqH2).next();
    let current: FaqItem | null = null;
    while (n.length && !n.is('h2')) {
      if (n.is('h3')) {
        current = { question: n.text().replace(/^\s*\d{1,2}[.)]\s*/, '').replace(/\s+/g, ' ').trim(), answer: '' };
        faqs.push(current);
      } else if (current && n.is('p')) current.answer = `${current.answer} ${n.text()}`.replace(/\s+/g, ' ').trim();
      n = n.next();
    }
  }
  if (faqs.length > 3) warnings.push(`${faqs.length} FAQs (the Safe Bio Writer allows at most 3, only for questions the article does not already answer).`);
  const sourcesH2 = $$('h2')
    .toArray()
    .find((e) => SOURCES_RE.test($$(e).text().trim()));
  const sources = sourcesH2 ? $$(sourcesH2).nextUntil('h2').find('a[href]').length : 0;
  if (!sources) warnings.push('The article has no sources list.');

  const words = wordCount(stripTags(html));
  if (words < 120) problems.push(`The article had only ${words} words.`);
  return {
    seoTitle: meta.seoTitle,
    metaDescription: meta.metaDescription,
    slug: meta.slug,
    h1,
    html,
    markdown,
    bioRows,
    bioHtml,
    faqs: faqs.filter((f) => f.question && f.answer),
    sources,
    words,
    problems,
    warnings,
  };
}

/** Sentences of an article's text, normalized (for comparing a fact-checked version with the original). */
function sentenceSet(html: string): string[] {
  return stripTags(html)
    .split(/(?<=[.!?])\s+/)
    .map((s) => normalizeText(s))
    .filter((s) => s.split(' ').length >= 5);
}

/**
 * The fact check may only remove or correct: a version that is longer, or whose sentences are mostly new, rewrote the
 * article instead (a fresh fact check is asked for).
 */
export function factCheckRewrote(beforeHtml: string, afterHtml: string): string | null {
  const before = wordCount(stripTags(beforeHtml));
  const after = wordCount(stripTags(afterHtml));
  if (after > before * 1.08 + 15) return `the checked version is longer (${after} words, was ${before})`;
  const old = new Set(sentenceSet(beforeHtml));
  const now = sentenceSet(afterHtml);
  const fresh = now.filter((s) => !old.has(s)).length;
  if (now.length >= 4 && fresh / now.length > 0.35) return `${fresh} of ${now.length} sentences are new (it rewrote the article)`;
  return null;
}
