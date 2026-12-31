import type { EffectiveTaskConfig } from '../settings-schema';
import { safeHeadings } from '@/modules/safe-bio-writer/dossier';
import type { TemplateVars } from './template';
import { languageName, wikipediaSite } from '../chatgpt/language';
import { expectedFaqCount } from '../writer-config';
import { customWordRange, profileTableFor } from '../writers/rules';

export interface VariableInput {
  moduleKey: string;
  keyword: string;
  secondaryKeywords: string[];
  exampleTitle: string | null;
  language: string;
  country: string;
  categories: string[];
  config: Pick<
    EffectiveTaskConfig,
    'maxWords' | 'faqCount' | 'quickBioRows' | 'tigramWordRange' | 'tigramFaqCount' | 'minKeywordOccurrences' | 'maxKeywordOccurrences' | 'maxExternalLinks'
  >;
  selectedTitle?: string | null;
}

/** Variables known from the task inputs and its configuration snapshot. */
export function baseVariables(input: VariableInput): TemplateVars {
  const rows = input.config.quickBioRows;
  const customRange = customWordRange(input.moduleKey);
  return {
    keyword: input.keyword,
    secondary_keywords: input.secondaryKeywords,
    example_title: input.exampleTitle ?? '',
    language: languageName(input.language),
    language_variant: input.language === 'de' ? 'German' : 'US English',
    country: input.country,
    selected_title: input.selectedTitle ?? '',
    max_words: input.config.maxWords,
    faq_count: expectedFaqCount(input.moduleKey, input.config),
    bio_rows_range: `${rows - 1}–${rows + 1}`,
    min_keyword_occurrences: input.config.minKeywordOccurrences,
    max_keyword_occurrences: input.config.maxKeywordOccurrences,
    word_range: customRange ? `${customRange[0]}–${customRange[1]} words` : input.config.tigramWordRange.replace(/\s*[-–]\s*/, '–') + ' words',
    table_heading: profileTableFor(input.moduleKey, input.language)?.heading ?? '',
    link_count: Math.min(7, Math.max(5, input.config.maxExternalLinks + 2)),
    wikipedia_site: wikipediaSite(input.language),
    categories: input.categories.join('\n'),
    // Safe Bio Writer headings (its facts table, FAQs and sources list), in the website's language.
    facts_heading: safeHeadings(input.language).facts,
    faq_heading: safeHeadings(input.language).faq,
    sources_heading: safeHeadings(input.language).sources,
  };
}

/** Stage-produced values: shown as "available after …" in previews, never faked. */
export const DOWNSTREAM_PLACEHOLDERS: Record<string, string> = {
  selected_title: 'available after TITLES (and title approval)',
  final_article: 'available after the article stage',
  dossier: 'available after the research step (the checked fact sheet)',
  article: 'available after the article step',
  research_notes: 'available after the research step (Celebrity Insight)',
  timeline: 'available after the timeline research step (Celebrity Story)',
  draft: 'available after the draft step (Celebrity Editor)',
  question_cloud: 'available after the question cloud step (Celebrity Cloud)',
  six_things: 'available after the six key things step (Celebrity Sixposts)',
  rankmath_issues: 'available after the WordPress draft is checked by Rank Math',
  image_brief: 'available after IMAGE_PLAN',
  photo_count: 'available when candidate photos are collected',
  problems: 'computed by the humanizer for each batch',
  paragraphs: 'computed by the humanizer for each batch',
};
