import { load } from 'cheerio';
import { parseCelebrity2Article, type Celebrity2Parse } from '../celebrity2-writer/parsers';
import type { CelebrityProKey } from '@/lib/writers/celebrity-pro';

/** The analysis section each writer asks for (English and German headings). */
const ANALYSIS_HEADING: Record<CelebrityProKey, { re: RegExp; name: string }> = {
  'celebrity-insight-writer': { re: /\b(our analysis|unsere einordnung)\b/i, name: '“Our Analysis”' },
  'celebrity-story-writer': { re: /\b(story tells us|tells us|geschichte zeigt|was .* zeigt)\b/i, name: '“What … Story Tells Us”' },
  'celebrity-editor-writer': { re: /\b(our take|unsere einschätzung)\b/i, name: '“Our Take”' },
  'celebrity-cloud-writer': { re: /\b(what we don[’']?t know|nicht bekannt)\b/i, name: '“What We Don’t Know”' },
  'celebrity-sixposts-writer': { re: /\b(bigger picture|gesamtbild)\b/i, name: '“The Bigger Picture”' },
};

/**
 * A Celebrity Insight / Story / Editor / Cloud / Sixposts article: the Celebrity 2 format (SEO lines, title, Family Profile table,
 * sections, conclusion, five FAQs), read by the same parser. A missing analysis section is a review note, not a
 * reason to ask again (the analysis at the end of each section may still be there).
 */
export function parseCelebrityProArticle(text: string, language: string, title: string | null | undefined, moduleKey: CelebrityProKey): Celebrity2Parse & { analysisSection: string | null } {
  const parsed = parseCelebrity2Article(text, language, title);
  const $ = load(`<body>${parsed.html}</body>`);
  const want = ANALYSIS_HEADING[moduleKey];
  const heading = $('h2')
    .toArray()
    .map((e) => $(e).text().trim())
    .find((t) => want.re.test(t));
  const warnings = heading ? parsed.warnings : [...parsed.warnings, `No ${want.name} analysis section was found.`];
  return { ...parsed, warnings, analysisSection: heading ?? null };
}

/**
 * Research notes (Insight), a timeline (Story), a question cloud (Cloud) or the six key things (Sixposts): usable when they are notes about the person, not a refusal or an
 * empty answer. A fresh prompt is sent otherwise.
 */
export function researchProblem(text: string): string | null {
  const t = text.trim();
  if (t.length < 400) return `The research answer was too short (${t.length} characters).`;
  if (!/https?:\/\//i.test(t) && !/\b(source|quelle)\b/i.test(t)) return 'The research answer named no sources.';
  return null;
}
