import { describe, expect, it } from 'vitest';
import { endLinkChoice, endLinkOverride, toggleEndLink } from '@/lib/end-link';
import { effectiveTaskConfig, siteOverridesSchema, taskOptionsSchema } from '@/lib/settings-schema';
import { defaultSettings } from '@/lib/settings-schema';

// Owner request 2026-12-19: “2 options: the previous article's link, or random/related. Turning previous on turns
// random/related off, and turning random/related on turns previous off.”
describe('the end link on a website: two switches, one or the other', () => {
  const global = { previousArticleLink: true, endLinkTarget: 'previous' };

  it('turning one on turns the other off; turning the lit one off leaves no end link', () => {
    expect(toggleEndLink('previous', 'related', true)).toBe('related');
    expect(toggleEndLink('related', 'previous', true)).toBe('previous');
    expect(toggleEndLink('off', 'related', true)).toBe('related');
    expect(toggleEndLink('related', 'related', false)).toBe('off');
    expect(toggleEndLink('previous', 'related', false)).toBe('previous');
  });

  it('stores each choice as the two settings the article stage reads', () => {
    expect(endLinkOverride('previous')).toEqual({ previousArticleLink: true, endLinkTarget: 'previous' });
    expect(endLinkOverride('related')).toEqual({ previousArticleLink: true, endLinkTarget: 'related' });
    expect(endLinkOverride('off')).toEqual({ previousArticleLink: false });
    for (const choice of ['previous', 'related', 'off'] as const) expect(endLinkChoice(endLinkOverride(choice), global)).toEqual({ choice, fromGlobal: false });
  });

  it('shows the global setting until the website chooses its own', () => {
    expect(endLinkChoice({}, global)).toEqual({ choice: 'previous', fromGlobal: true });
    expect(endLinkChoice({}, { previousArticleLink: true, endLinkTarget: 'related' })).toEqual({ choice: 'related', fromGlobal: true });
    expect(endLinkChoice({}, { previousArticleLink: false, endLinkTarget: 'related' })).toEqual({ choice: 'off', fromGlobal: true });
    expect(endLinkChoice({ endLinkTarget: 'related' }, global)).toEqual({ choice: 'related', fromGlobal: false });
  });

  it('reads the one-day “random” choice (v3.3.113) as related, and gives articles the website’s choice', () => {
    const site = siteOverridesSchema.parse({ seo: { endLinkTarget: 'random' } });
    expect(site.seo.endLinkTarget).toBe('related');
    expect(endLinkChoice(site.seo, global).choice).toBe('related');
    const settings = defaultSettings();
    expect(settings.seo.endLinkTarget).toBe('previous');
    expect(effectiveTaskConfig(settings, site, taskOptionsSchema.parse({})).endLinkTarget).toBe('related');
    expect(effectiveTaskConfig(settings, siteOverridesSchema.parse({}), taskOptionsSchema.parse({})).endLinkTarget).toBe('previous');
    expect(() => siteOverridesSchema.parse({ seo: { endLinkTarget: 'latest' } })).toThrow();
  });
});
