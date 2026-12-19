/**
 * The end line (“Also read: …”) as the owner sets it on a website (owner request 2026-12-19: “2 options: the
 * previous article's link, or random/related. Turning previous on turns random/related off, and the other way round”).
 *
 * Two switches over two stored settings:
 *  - previous on  → previousArticleLink: true,  endLinkTarget: 'previous'
 *  - related on   → previousArticleLink: true,  endLinkTarget: 'related' (a random post when none is related)
 *  - both off     → previousArticleLink: false (no end line)
 */
export type EndLinkChoice = 'previous' | 'related' | 'off';

type SeoValues = { previousArticleLink?: boolean; endLinkTarget?: string };

/** What the website's switches show: its own choice, else the global setting's. */
export function endLinkChoice(site: SeoValues, global: { previousArticleLink: boolean; endLinkTarget: string }): { choice: EndLinkChoice; fromGlobal: boolean } {
  const on = site.previousArticleLink ?? global.previousArticleLink;
  const target = site.endLinkTarget ?? global.endLinkTarget;
  return { choice: !on ? 'off' : target === 'previous' ? 'previous' : 'related', fromGlobal: site.previousArticleLink === undefined && site.endLinkTarget === undefined };
}

/** The website's settings for a choice. */
export function endLinkOverride(choice: EndLinkChoice): { previousArticleLink: boolean; endLinkTarget?: 'previous' | 'related' } {
  return choice === 'off' ? { previousArticleLink: false } : { previousArticleLink: true, endLinkTarget: choice };
}

/** A switch was turned on or off: turning one on turns the other off; turning the lit one off leaves both off. */
export function toggleEndLink(current: EndLinkChoice, which: 'previous' | 'related', on: boolean): EndLinkChoice {
  if (on) return which;
  return current === which ? 'off' : current;
}
