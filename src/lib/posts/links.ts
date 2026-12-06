import { load } from 'cheerio';
import type { Element } from 'domhandler';
import { normalizeText } from '@/lib/content/text';
import { placeLinks, placeableText } from '@/lib/links/place';
import { findPhrase, findRelatedAnchor, rankTargets, subjectOf, type TargetLike } from '@/lib/links/internal';
import { significantTokens } from '@/lib/links/verify';
import type { LinkProposals } from './answer';
import { sameSite } from './editable';

/**
 * “Update to latest”: the post's links brought up to date too (owner request 2026-12-05: “update the external links and the
 * internal links too. Keep the previous article's ones exactly as they are. Add 1 to 2 more internal links on any
 * word of the article”).
 *
 * - The internal-link lines (“Also read: <the previous article>”) are kept parts of the post (editable.ts): never
 *   given to ChatGPT, never changed here, and the posts they link are not linked a second time.
 * - Every other link of the post is opened. A link that moved within its own website gets its new address; a dead
 *   link (“not found”, gone, a website that no longer exists) gets ChatGPT's newer page when that page passes the
 *   same check as the article writer's links, otherwise its words stay as plain text. A link that could not be
 *   checked (blocked, timed out) stays exactly as it is: nothing is removed on a guess.
 * - ChatGPT may give a newer page for any external link and up to two new source links on words of the article
 *   (its ===LINKS=== part); each is opened and checked, and only what passes is used.
 * - One or two new internal links: published posts of the same website that the article already mentions (a person's
 *   name, a title), on those words, as the article writes them; each post is opened first.
 *
 * Planning is here (no network: a LinkChecker does the opening), so every rule is tested without the internet.
 */

export type LinkAction = 'kept-line' | 'ok' | 'moved' | 'replaced' | 'removed' | 'added' | 'rejected' | 'unchecked';

export interface LinkChange {
  action: LinkAction;
  scope: 'internal' | 'external';
  /** The linked words (for a line: the linked post's title). */
  anchor: string;
  /** The address before (for added and rejected: the proposed address). */
  url: string;
  /** The address after (moved, replaced, added). */
  newUrl?: string;
  /** The linked page's title, when known. */
  title?: string;
  reason: string;
  /** Who proposed it: the app's own check, or ChatGPT's answer. */
  by: 'app' | 'chatgpt';
}

export interface LinkSummary {
  checked: number;
  lines: number;
  moved: number;
  replaced: number;
  removed: number;
  addedInternal: number;
  addedExternal: number;
  unchecked: number;
}

export interface LinkUpdateResult {
  html: string;
  changes: LinkChange[];
  /** Things worth knowing that are not a change (“no related post is mentioned in the article”). */
  notes: string[];
  summary: LinkSummary;
  /** The addresses (as written before) the update changes or removes on purpose: not “lost” links. */
  changedHrefs: string[];
}

export type ProbeState = 'ok' | 'moved' | 'dead' | 'unknown';

export interface Probe {
  state: ProbeState;
  finalUrl?: string;
  note: string;
  /** The address's website could not be found at all (DNS): dead only when other websites answered meanwhile. */
  noHost?: boolean;
  title?: string;
}

/** Opens the addresses (wordpress/post-links.ts; a fake one in tests). */
export interface LinkChecker {
  /** A page of the website itself. */
  internal(url: string): Promise<Probe>;
  /** An address the post already links: is it still there? */
  external(url: string): Promise<Probe>;
  /** A new or newer external address, checked as strictly as the article writer's links (verify.ts). */
  verify(phrase: string, url: string): Promise<{ ok: boolean; reason: string; finalUrl?: string; title?: string }>;
}

export interface LinkUpdateInput {
  /** ChatGPT's article as HTML (editable.ts answerHtml), the {K} marks still in it. */
  html: string;
  siteUrl: string;
  keyword: string;
  /** The `href` of each of the post's own links ({L1} → links[0]…): any other link in the answer ChatGPT wrote itself. */
  ownLinks: string[];
  /** Links in the parts kept as they are (internal-link lines, linked images): never changed, never linked again. */
  keptHrefs: string[];
  /** The internal-link lines (“Also read: …”), kept exactly as they are: listed in the report. */
  lines: { anchor: string; url: string }[];
  proposals: LinkProposals;
  /** The website's published posts that may be linked. */
  targets: TargetLike[];
  post: { wpPostId: number; url: string; title: string; categoryIds: number[] };
  options: {
    /** New external links (ChatGPT's sources) allowed (Settings → SEO → External links). */
    addExternal: boolean;
    /** External links an article may have in all (Settings → SEO → Max external links). */
    maxExternal: number;
    /** New internal links to add (0, 1 or 2; Settings → SEO). */
    newInternal: number;
  };
}

/** At most this many new source links from ChatGPT per update. */
export const MAX_NEW_EXTERNAL = 2;
/** At most this many related posts are opened while looking for the new internal links. */
const MAX_INTERNAL_PROBES = 6;
/** At most this many links of a post are opened (a post with more keeps the rest as they are). */
export const MAX_CHECKED_LINKS = 60;

const LINKABLE = /^(?:https?:)?\/\/|^\/(?!\/)/i;

/** An address in a comparable form: no scheme, no www, no trailing slash, no #fragment. */
export function linkKey(href: string, siteUrl: string): string {
  try {
    const u = new URL(href.trim(), siteUrl);
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return href.trim();
  }
}

const absolute = (href: string, siteUrl: string) => {
  try {
    return new URL(href.trim(), siteUrl).toString();
  } catch {
    return null;
  }
};

const slugOf = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/\/+$/, '').split('/').pop() ?? '').toLowerCase();
  } catch {
    return '';
  }
};

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const textOf = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The addresses linked in some HTML. */
function hrefsIn(html: string): string[] {
  const $ = load(`<body>${html}</body>`);
  return $('a[href]')
    .toArray()
    .map((a) => ($(a).attr('href') ?? '').trim());
}

/** How many external links some HTML has. */
function externalLinksIn(html: string, siteUrl: string): number {
  return hrefsIn(html).filter((h) => LINKABLE.test(h) && !sameSite(h, siteUrl)).length;
}

type Verified = { ok: boolean; reason: string; finalUrl?: string; title?: string };

export async function updatePostLinks(input: LinkUpdateInput, checker: LinkChecker): Promise<LinkUpdateResult> {
  const { siteUrl } = input;
  const $ = load(`<body>${input.html}</body>`);
  const changes: LinkChange[] = input.lines.map((l) => ({ action: 'kept-line', scope: 'internal', anchor: l.anchor, url: l.url, reason: 'internal-link line (“Also read”): kept exactly as it is', by: 'app' }));
  const notes: string[] = [];
  const changedHrefs = new Set<string>();
  const own = new Set(input.ownLinks.map((h) => h.trim()));
  const unlink = (el: Element) => $(el).replaceWith($(el).html() ?? $(el).text());

  // ---- The links in ChatGPT's article, by address (each address is opened once).
  type Item = { el: Element; href: string; anchor: string };
  const all: Item[] = ($('a[href]').toArray() as Element[])
    .filter((a) => !$(a).parents('a').length)
    .map((a) => ({ el: a, href: ($(a).attr('href') ?? '').trim(), anchor: textOf($(a).text()) }))
    .filter((it) => LINKABLE.test(it.href) && absolute(it.href, siteUrl));

  // Links ChatGPT wrote itself (the prompt asks for its proposals in ===LINKS=== instead): checked as new links.
  const written = all.filter((it) => !own.has(it.href));
  const groups = new Map<string, Item[]>();
  for (const it of all.filter((x) => own.has(x.href))) {
    const list = groups.get(it.href) ?? [];
    list.push(it);
    groups.set(it.href, list);
  }
  const hrefs = [...groups.keys()];
  if (hrefs.length > MAX_CHECKED_LINKS) notes.push(`The post has ${hrefs.length} different links; the first ${MAX_CHECKED_LINKS} were checked and the others stay as they are.`);

  // A newer page ChatGPT gave for a link, by the link's address.
  const newer = new Map<string, string>();
  for (const r of input.proposals.replace) {
    const href = input.ownLinks[r.n - 1]?.trim();
    if (href && !newer.has(href)) newer.set(href, r.url);
  }

  const setHref = (items: Item[], url: string, external: boolean) => {
    for (const it of items) {
      $(it.el).attr('href', url);
      if (external && !/\bnoopener\b/.test($(it.el).attr('rel') ?? '')) $(it.el).attr('rel', `${$(it.el).attr('rel') ?? ''} noopener`.trim());
    }
  };

  type Outcome = { href: string; items: Item[]; internal: boolean; probe: Probe | null; replacement: (Verified & { url: string }) | null };
  const checked = await pool(hrefs.slice(0, MAX_CHECKED_LINKS), 3, async (href): Promise<Outcome> => {
    const items = groups.get(href)!;
    const url = absolute(href, siteUrl)!;
    const internal = sameSite(href, siteUrl);
    if (internal) return { href, items, internal, probe: await checker.internal(url), replacement: null };
    const proposed = newer.get(href);
    if (proposed && linkKey(proposed, siteUrl) !== linkKey(url, siteUrl)) {
      const v = await checker.verify(items[0].anchor, proposed);
      // A checked newer page: the old address need not be opened.
      if (v.ok) return { href, items, internal, probe: null, replacement: { url: proposed, ...v } };
      return { href, items, internal, probe: await checker.external(url), replacement: { url: proposed, ...v } };
    }
    return { href, items, internal, probe: await checker.external(url), replacement: null };
  });

  // Other websites answered meanwhile: an address whose website cannot be found at all is gone (not “no internet”).
  const online = checked.some((o) => !o.internal && ((o.probe && o.probe.state !== 'unknown') || o.replacement?.ok));

  for (const o of checked) {
    const scope = o.internal ? 'internal' : 'external';
    const anchor = o.items[0].anchor;
    const base = { scope, anchor, url: o.href } as const;
    if (o.replacement && !o.replacement.ok) changes.push({ ...base, action: 'rejected', url: o.replacement.url, reason: `ChatGPT's newer page was not used: ${o.replacement.reason}`, by: 'chatgpt' });
    if (o.replacement?.ok) {
      const to = o.replacement.finalUrl ?? o.replacement.url;
      setHref(o.items, to, true);
      changedHrefs.add(o.href);
      changes.push({ ...base, action: 'replaced', newUrl: to, title: o.replacement.title, reason: `ChatGPT's newer page, checked: ${o.replacement.reason}`, by: 'chatgpt' });
      continue;
    }
    const p = o.probe!;
    let state = p.state;
    let note = p.note;
    if (state === 'unknown' && p.noHost && online) {
      state = 'dead';
      note = 'the website no longer exists (its address cannot be found)';
    }
    if (state === 'ok') {
      changes.push({ ...base, action: 'ok', reason: p.note, title: p.title, by: 'app' });
    } else if (state === 'moved' && p.finalUrl) {
      setHref(o.items, p.finalUrl, !o.internal);
      changedHrefs.add(o.href);
      changes.push({ ...base, action: 'moved', newUrl: p.finalUrl, title: p.title, reason: p.note, by: 'app' });
    } else if (state === 'dead') {
      // A post of the website that only changed its address: the same slug at a new address.
      const slug = o.internal ? slugOf(absolute(o.href, siteUrl)!) : '';
      const moved = slug ? input.targets.find((t) => slugOf(t.url) === slug && linkKey(t.url, siteUrl) !== linkKey(o.href, siteUrl)) : undefined;
      const there = moved ? await checker.internal(moved.url) : null;
      if (moved && there && (there.state === 'ok' || there.state === 'moved')) {
        const to = there.finalUrl ?? moved.url;
        setHref(o.items, to, false);
        changedHrefs.add(o.href);
        changes.push({ ...base, action: 'moved', newUrl: to, title: moved.title, reason: `the old address is gone (${note}); the same post is now at this address`, by: 'app' });
      } else {
        for (const it of o.items) unlink(it.el);
        changedHrefs.add(o.href);
        changes.push({ ...base, action: 'removed', reason: `${note}; the link was removed and its words kept`, by: 'app' });
      }
    } else {
      changes.push({ ...base, action: 'unchecked', reason: `could not be checked (${note}); left as it is`, by: 'app' });
    }
  }

  // ---- Links ChatGPT wrote into the article itself: new links, checked as such.
  let addedExternal = 0;
  for (const it of written) {
    const internal = sameSite(it.href, siteUrl);
    const base = { scope: internal ? 'internal' : 'external', anchor: it.anchor, url: it.href, by: 'chatgpt' } as const;
    if (internal) {
      unlink(it.el);
      changes.push({ ...base, action: 'rejected', reason: 'ChatGPT linked a page of this website; internal links are chosen by the app' });
      continue;
    }
    if (!input.options.addExternal) {
      unlink(it.el);
      changes.push({ ...base, action: 'rejected', reason: 'external links are switched off for this website (Settings → SEO)' });
      continue;
    }
    // The count includes this link itself.
    if (addedExternal >= MAX_NEW_EXTERNAL || externalLinksIn($('body').html() ?? '', siteUrl) > input.options.maxExternal) {
      unlink(it.el);
      changes.push({ ...base, action: 'rejected', reason: `more new links than allowed (at most ${MAX_NEW_EXTERNAL} per update, ${input.options.maxExternal} in an article)` });
      continue;
    }
    const v: Verified = normalizeText(it.anchor) === normalizeText(input.keyword) ? { ok: false, reason: 'the words are the main keyword' } : await checker.verify(it.anchor, absolute(it.href, siteUrl)!);
    if (v.ok) {
      const to = v.finalUrl ?? it.href;
      $(it.el).attr('href', to).attr('rel', 'noopener');
      addedExternal++;
      changes.push({ ...base, action: 'added', newUrl: to, title: v.title, reason: `checked: ${v.reason}` });
    } else {
      unlink(it.el);
      changes.push({ ...base, action: 'rejected', reason: `not used: ${v.reason}` });
    }
  }

  let html = $('body').html() ?? input.html;

  // ---- New source links ChatGPT proposed in ===LINKS===.
  const linked = () => new Set([...hrefsIn(html), ...input.keptHrefs].map((h) => linkKey(h, siteUrl)));
  for (const p of input.proposals.add) {
    const base = { scope: 'external', anchor: p.phrase, url: p.url, by: 'chatgpt' } as const;
    if (!input.options.addExternal) {
      changes.push({ ...base, action: 'rejected', reason: 'external links are switched off for this website (Settings → SEO)' });
      continue;
    }
    if (sameSite(p.url, siteUrl)) {
      changes.push({ ...base, action: 'rejected', reason: 'a page of this website; internal links are chosen by the app' });
      continue;
    }
    if (addedExternal >= MAX_NEW_EXTERNAL || externalLinksIn(html, siteUrl) >= input.options.maxExternal) {
      changes.push({ ...base, action: 'rejected', reason: `more new links than allowed (at most ${MAX_NEW_EXTERNAL} per update, ${input.options.maxExternal} in an article)` });
      continue;
    }
    if (linked().has(linkKey(p.url, siteUrl))) {
      changes.push({ ...base, action: 'rejected', reason: 'the article links this address already' });
      continue;
    }
    const words = findPhrase(placeableText(html), p.phrase);
    if (!words) {
      changes.push({ ...base, action: 'rejected', reason: 'these words are not in the updated article (outside headings and links)' });
      continue;
    }
    if (normalizeText(words) === normalizeText(input.keyword)) {
      changes.push({ ...base, action: 'rejected', reason: 'the words are the main keyword' });
      continue;
    }
    const v = await checker.verify(words, p.url);
    if (!v.ok) {
      changes.push({ ...base, action: 'rejected', reason: `not used: ${v.reason}` });
      continue;
    }
    const to = v.finalUrl ?? p.url;
    const placed = placeLinks(html, [{ anchor: words, url: to, kind: 'ext' }], { keyword: input.keyword, proseFirst: true });
    if (!placed.placed.length) {
      changes.push({ ...base, action: 'rejected', reason: `not placed: ${placed.skipped[0]?.reason ?? 'no place for it'}` });
      continue;
    }
    html = placed.html;
    addedExternal++;
    changes.push({ ...base, anchor: words, action: 'added', newUrl: to, title: v.title, reason: `ChatGPT's source, checked: ${v.reason}` });
  }

  // ---- One or two new internal links: published posts of the website that the article already mentions.
  let addedInternal = 0;
  if (input.options.newInternal > 0) {
    const taken = linked();
    taken.add(linkKey(input.post.url, siteUrl));
    const body = placeableText(html);
    const bodyWords = new Set(normalizeText(body).split(' ').filter(Boolean));
    const mentioned = (phrase: string | null | undefined) => {
      const words = normalizeText(phrase ?? '').split(' ').filter(Boolean);
      return words.length >= 2 && words.every((w) => bodyWords.has(w));
    };
    const ranked = rankTargets(
      { keyword: input.keyword, secondary: [], title: input.post.title, categoryExternalId: input.post.categoryIds[0] ?? null, ownPostId: input.post.wpPostId, ownUrl: input.post.url },
      input.targets.filter((t) => !taken.has(linkKey(t.url, siteUrl))),
    );
    const usedAnchors = new Set<string>();
    const candidates: { target: TargetLike; anchor: string; why: string }[] = [];
    for (const r of ranked) {
      const t = r.target;
      // Quick test first (a large website has thousands of posts): the post's words must all be in the article.
      const titleStart = t.title.split(/\s[:–—|-]\s|:\s/)[0] ?? '';
      if (![t.keyword, titleStart, subjectOf(t.keyword ?? ''), subjectOf(t.title)].some(mentioned)) continue;
      const anchor = findRelatedAnchor(body, t, input.keyword);
      if (!anchor || usedAnchors.has(normalizeText(anchor))) continue;
      // A post that is not on the article's topic is linked only on a name or title the article writes out.
      if (!r.related && significantTokens(anchor).length < 2) continue;
      usedAnchors.add(normalizeText(anchor));
      candidates.push({ target: t, anchor, why: r.reasons.join('; ') });
      if (candidates.length >= MAX_INTERNAL_PROBES) break;
    }
    for (const c of candidates) {
      if (addedInternal >= input.options.newInternal) break;
      const there = await checker.internal(c.target.url);
      if (there.state !== 'ok' && there.state !== 'moved') {
        notes.push(`Not linked: “${c.target.title}” (${there.note}).`);
        continue;
      }
      const to = there.finalUrl ?? c.target.url;
      const placed = placeLinks(html, [{ anchor: c.anchor, url: to, kind: 'int' }], { keyword: input.keyword, proseFirst: true });
      if (!placed.placed.length) continue;
      html = placed.html;
      addedInternal++;
      changes.push({ action: 'added', scope: 'internal', anchor: c.anchor, url: to, newUrl: to, title: c.target.title, reason: `a published post of this website that the article mentions${c.why ? ` (${c.why})` : ''}`, by: 'app' });
    }
    if (addedInternal < input.options.newInternal) {
      notes.push(
        addedInternal
          ? `Only ${addedInternal} new internal link: no other published post of the website is mentioned in the article.`
          : input.targets.length
            ? 'No new internal link: no other published post of the website is mentioned in the article (by its person’s name or its title).'
            : 'No new internal link: the website has no other published posts the app knows of.',
      );
    }
  }

  const count = (a: LinkAction, scope?: 'internal' | 'external') => changes.filter((c) => c.action === a && (!scope || c.scope === scope)).length;
  return {
    html,
    changes,
    notes,
    changedHrefs: [...changedHrefs],
    summary: {
      checked: checked.length,
      lines: input.lines.length,
      moved: count('moved'),
      replaced: count('replaced'),
      removed: count('removed'),
      addedInternal,
      addedExternal,
      unchecked: count('unchecked'),
    },
  };
}

/** A link change happened that is worth writing to WordPress (not only “still fine” or “could not check”). */
export function linksChanged(result: Pick<LinkUpdateResult, 'changes'>): boolean {
  return result.changes.some((c) => ['moved', 'replaced', 'removed', 'added'].includes(c.action));
}
