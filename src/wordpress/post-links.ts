import { load } from 'cheerio';
import type { Website } from '@prisma/client';
import { db } from '@/lib/db';
import { parseJson } from '@/lib/json';
import { getSettings, parseSiteOverrides } from '@/lib/settings';
import { effectiveTaskConfig, taskOptionsSchema } from '@/lib/settings-schema';
import { LinkFetchError, safeFetch } from '@/lib/links/net';
import { pageFacts, siteKey, stripTracking, verifyLink } from '@/lib/links/verify';
import type { TargetLike } from '@/lib/links/internal';
import { updatePostLinks, type LinkChecker, type LinkUpdateResult, type Probe } from '@/lib/posts/links';
import type { LinkProposals } from '@/lib/posts/answer';
import { sameSite, type EditablePost } from '@/lib/posts/editable';
import { refreshLinkIndex } from './link-index';

/**
 * “Update to latest”, the links (lib/posts/links.ts): opening the addresses, and the website's published posts that
 * may be linked. Opening a page never changes anything; the website's own pages are opened like the internal-link
 * stage does (its address may be on the local network), every other page through the guarded fetch (no private
 * addresses, no redirects to another website).
 */

const sameAddress = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/** A deep page that now opens the website's home page: the page was removed. */
function toHomePage(from: string, to: string): boolean {
  try {
    const a = new URL(from);
    const b = new URL(to);
    return a.pathname.replace(/\/+$/, '').length > 0 && (b.pathname === '/' || b.pathname === '') && !b.search;
  } catch {
    return false;
  }
}

function probeOf(url: string, res: { status: number; finalUrl: string; contentType: string; body: string }, sameWebsite: (to: string) => boolean): Probe {
  if (res.status === 404 || res.status === 410) return { state: 'dead', note: `“not found” (HTTP ${res.status})` };
  if (res.status < 200 || res.status >= 300) return { state: 'unknown', note: `HTTP ${res.status}` };
  if (!sameWebsite(res.finalUrl)) return { state: 'unknown', note: `now opens another website (${new URL(res.finalUrl).hostname})` };
  if (toHomePage(url, res.finalUrl)) return { state: 'dead', note: 'the page was removed (it now opens the home page)' };
  const facts = /html/i.test(res.contentType) ? pageFacts(res.body) : null;
  if (facts?.soft404) return { state: 'dead', note: `the page says “not found” (${facts.title.slice(0, 60)})` };
  const title = facts?.title || undefined;
  const final = stripTracking(res.finalUrl);
  if (!sameAddress(final, url)) return { state: 'moved', finalUrl: final, note: 'the page moved within its website; its new address is used', title };
  return { state: 'ok', note: 'the page opens', title };
}

function failed(error: unknown): Probe {
  if (error instanceof LinkFetchError) {
    if (error.code === 'DNS') return { state: 'unknown', note: 'its website cannot be found', noHost: true };
    if (error.code === 'REDIRECT_REFUSED') return { state: 'unknown', note: `now ${error.message}` };
    if (error.code === 'TIMEOUT') return { state: 'unknown', note: 'no answer in time' };
    return { state: 'unknown', note: error.message.slice(0, 120) };
  }
  return { state: 'unknown', note: (error as Error).message.slice(0, 120) };
}

export function postLinkChecker(site: Pick<Website, 'publicUrl' | 'language'>, opts: { timeoutMs: number; keyword: string; onCheck?: () => Promise<void> | void }): LinkChecker {
  const host = new URL(site.publicUrl).hostname;
  const hosts = [host, host.startsWith('www.') ? host.slice(4) : `www.${host}`];
  const acceptLanguage = site.language === 'de' ? 'de-DE,de;q=0.9' : 'en-US,en;q=0.9';
  const done = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await p;
    } finally {
      await opts.onCheck?.();
    }
  };
  return {
    internal: (url) =>
      done(
        safeFetch(url, { trustedHosts: hosts, timeoutMs: opts.timeoutMs, maxBytes: 3_000_000, acceptLanguage, allowRedirect: (_from, to) => sameSite(to.toString(), site.publicUrl) })
          .then((res) => probeOf(url, res, (to) => sameSite(to, site.publicUrl)))
          .catch(failed),
      ),
    external: (url) => {
      const origin = siteKey(new URL(url).hostname);
      return done(
        safeFetch(url, { timeoutMs: opts.timeoutMs, maxBytes: 2_000_000, acceptLanguage, allowRedirect: (_from, to) => siteKey(to.hostname) === origin })
          .then((res) => probeOf(url, res, (to) => siteKey(new URL(to).hostname) === origin))
          .catch(failed),
      );
    },
    verify: (phrase, url) => done(verifyLink({ phrase, url }, site.language, { timeoutMs: opts.timeoutMs }, { alsoIdentifies: [opts.keyword] })),
  };
}

/**
 * The website's published posts that may be linked: the internal-link index (refreshed when it is old, as for new
 * articles) and the posts read for “Update to latest”.
 */
export async function linkTargetsOf(site: Website): Promise<{ targets: TargetLike[]; note: string | null }> {
  let note: string | null = null;
  try {
    const r = await refreshLinkIndex(site);
    if (r.warning) note = r.warning;
  } catch (error) {
    note = `The list of the website's posts was not refreshed (${(error as Error).message.split('\n')[0]}); the last one was used.`;
  }
  const [rows, posts] = await Promise.all([
    db.linkTarget.findMany({ where: { websiteId: site.id, status: 'ACTIVE' } }),
    db.sitePost.findMany({ where: { websiteId: site.id, status: 'publish' }, select: { id: true, wpPostId: true, url: true, title: true, slug: true, categoryIds: true, focusKeyword: true, publishedAt: true } }),
  ]);
  const byPost = new Map<number, TargetLike>();
  for (const r of rows) byPost.set(r.wpPostId, { id: r.id, wpPostId: r.wpPostId, url: r.url, title: r.title, slug: r.slug, categoryIds: parseJson<number[]>(r.categoryIds, []), keyword: r.keyword, excerpt: r.excerpt, publishedAt: r.publishedAt });
  for (const p of posts) {
    const known = byPost.get(p.wpPostId);
    if (known) {
      if (!known.keyword && p.focusKeyword) known.keyword = p.focusKeyword;
      continue;
    }
    byPost.set(p.wpPostId, { id: p.id, wpPostId: p.wpPostId, url: p.url, title: p.title, slug: p.slug, categoryIds: parseJson<number[]>(p.categoryIds, []), keyword: p.focusKeyword, excerpt: null, publishedAt: p.publishedAt });
  }
  return { targets: [...byPost.values()], note };
}

/** No network (a link check that failed as a whole): the post's links stay, links ChatGPT wrote are left out. */
const OFFLINE: LinkChecker = {
  internal: async () => ({ state: 'unknown', note: 'not checked' }),
  external: async () => ({ state: 'unknown', note: 'not checked' }),
  verify: async () => ({ ok: false, reason: 'not checked' }),
};

const hrefsOf = (html: string) =>
  load(`<body>${html}</body>`)('a[href]')
    .toArray()
    .map((a) => (a.attribs.href ?? '').trim())
    .filter(Boolean);

/**
 * The links of an update brought up to date (lib/posts/links.ts) with the website's settings: new source links only
 * when external links are on (Settings → SEO, or the website's own settings), new internal links only when internal
 * links are on, as many as Settings → SEO → “Update to Latest: new internal links per post”.
 */
export async function linksForUpdate(input: {
  site: Website;
  post: { wpPostId: number; url: string; title: string; categoryIds: string };
  base: EditablePost;
  html: string;
  proposals: LinkProposals;
  keyword: string;
  heartbeat?: () => Promise<unknown>;
}): Promise<LinkUpdateResult> {
  const settings = await getSettings();
  const config = effectiveTaskConfig(settings, parseSiteOverrides(input.site.settingsOverrides), taskOptionsSchema.parse({}));
  const { targets, note } = await linkTargetsOf(input.site);
  let last = Date.now();
  const checker = postLinkChecker(input.site, {
    timeoutMs: settings.advanced.linkCheckTimeoutSec * 1000,
    keyword: input.keyword,
    // Keeps the worker's claim on the job while many links are opened.
    onCheck: async () => {
      if (!input.heartbeat || Date.now() - last < 15_000) return;
      last = Date.now();
      await input.heartbeat();
    },
  });
  const plan = {
    html: input.html,
    siteUrl: input.site.publicUrl,
    keyword: input.keyword,
    ownLinks: input.base.links.map((l) => (load(l.outer)('a').attr('href') ?? '').trim()),
    keptHrefs: [...input.base.keeps.map((k) => k.raw), ...input.base.tail].flatMap(hrefsOf),
    lines: input.base.lineLinks,
    proposals: input.proposals,
    targets,
    post: { wpPostId: input.post.wpPostId, url: input.post.url, title: input.post.title, categoryIds: parseJson<number[]>(input.post.categoryIds, []) },
    options: { addExternal: config.externalLinks, maxExternal: config.maxExternalLinks, newInternal: config.internalLinks ? settings.seo.updateInternalLinks : 0 },
  };
  try {
    const result = await updatePostLinks(plan, checker);
    if (note) result.notes.unshift(note);
    return result;
  } catch (error) {
    const result = await updatePostLinks({ ...plan, proposals: { replace: [], add: [] }, options: { ...plan.options, newInternal: 0 } }, OFFLINE);
    result.notes.unshift(`The links could not be checked (${(error as Error).message.split('\n')[0]}): they stay as they are.`);
    return result;
  }
}
