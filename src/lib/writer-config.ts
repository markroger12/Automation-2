import type { EffectiveTaskConfig } from './settings-schema';
import { customFaqRule, customWordRange } from './writers/rules';
import { isCelebrityPro } from './writers/celebrity-pro';

/**
 * Per-writer numbers used by the prompts, the SEO check and the quality gate. Celebrity 2's prompt asks for exactly
 * five FAQs and a 1,200–1,300-word main body; with the direct answer, the Family Profile table and the FAQs the whole
 * article is about 1,350–1,650 words (the owner's Andrea Soros example: see tests/unit/celebrity2-writer.test.ts).
 */
export const CELEBRITY2_FAQ_COUNT = 5;
export const CELEBRITY2_WORD_RANGE: [number, number] = [1300, 1600];
export const SAFE_BIO_WORD_RANGE: [number, number] = [400, 2400];
/** Celebrity Insight / Story / Editor / Cloud / Sixposts: about 1,400–1,800 words asked for; shorter is right when facts are thin. */
export const CELEBRITY_PRO_WORD_RANGE: [number, number] = [1100, 2100];

export function expectedFaqCount(moduleKey: string, config: Pick<EffectiveTaskConfig, 'faqCount' | 'tigramFaqCount'>): number {
  if (moduleKey === 'tigram-writer') return config.tigramFaqCount;
  if (moduleKey === 'celebrity2-writer' || isCelebrityPro(moduleKey)) return CELEBRITY2_FAQ_COUNT;
  // Safe Bio Writer: FAQs are optional (0–3, only questions the article does not answer).
  if (moduleKey === 'safe-bio-writer') return 0;
  const custom = customFaqRule(moduleKey);
  if (custom) return custom.count;
  return config.faqCount;
}

/** Word range checked by the SEO check, or null (the Celebrity writer: at most `maxWords`). */
export function wordRangeFor(moduleKey: string, config: Pick<EffectiveTaskConfig, 'tigramWordRange'>): [number, number] | null {
  if (moduleKey === 'celebrity2-writer') return CELEBRITY2_WORD_RANGE;
  if (isCelebrityPro(moduleKey)) return CELEBRITY_PRO_WORD_RANGE;
  // Safe Bio Writer: length follows the verified facts (short is fine); only a sanity range.
  if (moduleKey === 'safe-bio-writer') return SAFE_BIO_WORD_RANGE;
  const custom = customWordRange(moduleKey);
  if (custom) return custom;
  if (moduleKey !== 'tigram-writer') return null;
  const range = config.tigramWordRange.split(/\s*[-–]\s*/).map(Number);
  return range.length === 2 && range.every(Number.isFinite) ? [range[0], range[1]] : null;
}
