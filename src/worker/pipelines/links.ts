import { load } from 'cheerio';
import { db } from '@/lib/db';
import { getSettings } from '@/lib/settings';
import { parseJson, stringArray } from '@/lib/json';
import { NeedsReviewError } from '@/lib/pipeline-errors';
import { htmlToMarkdown } from '@/lib/content/html-to-markdown';
import { stripTrackingHrefs } from '@/lib/content/markdown';
import { makeSlug, normalizeText, stripTags } from '@/lib/content/text';
import { parseLinkCandidates, verifyLink, linkPolicy, type LinkKind } from '@/lib/links/verify';
import { placeLinks, placeableText } from '@/lib/links/place';
import { chooseLineTarget, findPhrase, findRelatedAnchor, previousArticleTarget, randomOrder, rankTargets, seededRandom, type TargetLike } from '@/lib/links/internal';
import { safeFetch } from '@/lib/links/net';
import type { StageManifest } from '@/modules/types';
import { refreshLinkIndex } from '@/wordpress/link-index';
import type { PipelineContext, PipelineStage } from '../pipeline/types';
import { bind, waiting } from './common';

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

// ------------------------------------------------------------- EXTERNAL_LINKS

/** Markdown links replaced by their text: `[label](https://…)` → `label`. */
export function unlinkMarkdown(md: string): string {
  return md.replace(/\[([^\]\n]+)\]\(\s*<?https?:\/\/(?:[^()\s]|\([^()\s]*\))+>?(?:\s+"[^"]*")?\)/g, '$1');
}

interface ExternalDecision {
  phrase: string;
  url: string;
  finalUrl?: string;
  kind?: LinkKind;
  accepted: boolean;
  reason: string;
}

export function externalLinks(manifest: StageManifest): PipelineStage {
  return bind(manifest, {
    shouldRun: (ctx) => ctx.config.externalLinks && ctx.config.maxExternalLinks > 0,
    run: async (ctx) => {
      const body = ctx.task.bodyHtml ?? '';
      if (!body.trim()) throw new NeedsReviewError('There is no article body to add links to.', ['Article body missing'], 'Regenerate the article stage, then Retry.');
      // The article's own links go as their text only: ChatGPT needs the wording, and the composer changes typed
      // markdown links (owner report: “]( https://…”, the prompt could not be placed).
      const res = await ctx.askChatGPT('EXTERNAL_LINKS', { final_article: unlinkMarkdown(htmlToMarkdown(body)) });
      if (res.status === 'waiting') return waiting('Waiting for ChatGPT: link suggestions');
      const settings = await getSettings();
      const keyword = normalizeText(ctx.task.focusKeyword ?? ctx.task.keyword);
      const bodyText = stripTags(body);
      const decisions: ExternalDecision[] = [];
      const candidates = parseLinkCandidates(res.text);
      const toVerify: { phrase: string; url: string }[] = [];
      for (const c of candidates) {
        const policy = linkPolicy(c.url, ctx.task.language);
        if (normalizeText(c.phrase) === keyword) decisions.push({ ...c, accepted: false, reason: 'anchor is the primary focus keyword' });
        else if (!bodyText.includes(c.phrase)) decisions.push({ ...c, accepted: false, reason: 'phrase does not appear exactly in the article' });
        else if (!policy.ok) decisions.push({ ...c, accepted: false, reason: policy.reason ?? 'not allowed' });
        else toVerify.push(c);
      }
      await ctx.progress(`Verifying ${toVerify.length} link candidate(s)…`);
      const verified = await pool(toVerify, 3, async (c) => ({ c, v: await verifyLink(c, ctx.task.language, { timeoutMs: settings.advanced.linkCheckTimeoutSec * 1000 }) }));
      const passed: { phrase: string; url: string; finalUrl: string; kind: LinkKind; priority: number; reason: string }[] = [];
      for (const { c, v } of verified) {
        if (v.ok) passed.push({ ...c, finalUrl: v.finalUrl!, kind: v.kind, priority: v.priority, reason: v.reason });
        else decisions.push({ ...c, kind: v.kind, accepted: false, reason: v.reason });
      }
      // Highest priority first; Wikipedia may make up at most half of the added links.
      const ordered = passed.map((p, i) => ({ ...p, i })).sort((a, b) => b.priority - a.priority || a.i - b.i);
      const max = ctx.config.maxExternalLinks;
      let html = stripTrackingHrefs(body);
      let nonWiki = 0;
      let wiki = 0;
      const place = (p: (typeof ordered)[number]) => {
        const r = placeLinks(html, [{ anchor: p.phrase, url: p.finalUrl, kind: 'ext' }], { keyword: ctx.task.focusKeyword ?? ctx.task.keyword });
        if (r.placed.length) {
          html = r.html;
          decisions.push({ phrase: p.phrase, url: p.url, finalUrl: p.finalUrl, kind: p.kind, accepted: true, reason: p.reason });
          return true;
        }
        decisions.push({ phrase: p.phrase, url: p.url, finalUrl: p.finalUrl, kind: p.kind, accepted: false, reason: `verified, but not placed: ${r.skipped[0]?.reason ?? 'no position'}` });
        return false;
      };
      for (const p of ordered.filter((x) => x.kind !== 'wikipedia')) {
        if (nonWiki >= max) {
          decisions.push({ phrase: p.phrase, url: p.url, finalUrl: p.finalUrl, kind: p.kind, accepted: false, reason: `limit of ${max} external links reached` });
          continue;
        }
        if (place(p)) nonWiki++;
      }
      for (const p of ordered.filter((x) => x.kind === 'wikipedia')) {
        if (nonWiki + wiki >= max) {
          decisions.push({ phrase: p.phrase, url: p.url, finalUrl: p.finalUrl, kind: p.kind, accepted: false, reason: `limit of ${max} external links reached` });
          continue;
        }
        if (wiki + 1 > nonWiki) {
          decisions.push({ phrase: p.phrase, url: p.url, finalUrl: p.finalUrl, kind: p.kind, accepted: false, reason: 'Wikipedia may be at most half of the added links' });
          continue;
        }
        if (place(p)) wiki++;
      }
      const accepted = decisions.filter((d) => d.accepted);
      for (const d of decisions) await ctx.log(`Link ${d.accepted ? 'accepted' : 'rejected'}: “${d.phrase}” → ${d.url} — ${d.reason}`, d.accepted ? 'info' : 'debug');
      // Informational only: an article without external links is still complete (spec §9: a warning, not an error).
      const notes = accepted.length ? [] : [candidates.length ? `None of the ${candidates.length} suggested links passed verification; the article was kept without external links.` : 'ChatGPT suggested no usable links; the article was kept without external links.'];
      return {
        outcome: 'completed',
        outputHtml: html,
        prompt: res.prompt,
        output: res.text,
        data: { candidates: candidates.length, accepted, rejected: decisions.filter((d) => !d.accepted), warnings: [], notes },
        message: `${accepted.length} verified link(s) added${decisions.length - accepted.length ? `, ${decisions.length - accepted.length} rejected` : ''}`,
      };
    },
  });
}

/**
 * Celebrity 2's link check (its EXTERNAL_LINKS stage): the owner's prompt has ChatGPT put its source links into the
 * article itself, so no link prompt is sent. Every link is opened and checked as the Celebrity writer's suggestions
 * are (allowed site, reachable, not a “not found” or disambiguation page, about the anchor or the article's person);
 * a failing link becomes its plain text. With external links switched off in Settings, every link becomes text.
 */
export function articleLinkCheck(manifest: StageManifest): PipelineStage {
  return bind(manifest, {
    run: async (ctx) => {
      const body = ctx.task.bodyHtml ?? '';
      if (!body.trim()) throw new NeedsReviewError('There is no article body to check links in.', ['Article body missing'], 'Regenerate the article stage, then Retry.');
      const $ = load(`<body>${stripTrackingHrefs(body)}</body>`);
      const anchors = $('a[href]')
        .toArray()
        .filter((a) => /^https?:\/\//i.test($(a).attr('href') ?? '') && !($(a).attr('data-bas-link') ?? '').startsWith('int'));
      const unlink = (a: (typeof anchors)[number]) => $(a).replaceWith($(a).html() ?? $(a).text());
      if (!ctx.config.externalLinks) {
        anchors.forEach(unlink);
        return { outcome: 'completed', outputHtml: $('body').html() ?? body, data: { checked: 0, accepted: [], rejected: [], warnings: [], notes: ['External links are switched off in Settings; the article’s links were kept as text.'] }, message: `External links off: ${anchors.length} link(s) kept as text` };
      }
      const settings = await getSettings();
      const keyword = ctx.task.focusKeyword ?? ctx.task.keyword;
      const people = [...new Set([keyword, ctx.task.keyword])];
      const items = anchors.map((a) => ({ a, phrase: $(a).text().replace(/\s+/g, ' ').trim(), url: $(a).attr('href')!.trim() }));
      await ctx.progress(`Checking ${items.length} source link(s) of the article…`);
      const results = await pool(items, 3, async (it) => {
        if (normalizeText(it.phrase) === normalizeText(keyword)) return { it, ok: false, reason: 'anchor is the primary focus keyword', finalUrl: undefined as string | undefined, kind: undefined as LinkKind | undefined };
        const v = await verifyLink({ phrase: it.phrase, url: it.url }, ctx.task.language, { timeoutMs: settings.advanced.linkCheckTimeoutSec * 1000 }, { alsoIdentifies: people });
        return { it, ok: v.ok, reason: v.reason, finalUrl: v.finalUrl, kind: v.kind };
      });
      const accepted: ExternalDecision[] = [];
      const rejected: ExternalDecision[] = [];
      for (const r of results) {
        const decision = { phrase: r.it.phrase, url: r.it.url, finalUrl: r.finalUrl, kind: r.kind, accepted: r.ok, reason: r.reason };
        if (r.ok) {
          $(r.it.a).attr('href', r.finalUrl ?? r.it.url).attr('data-bas-link', 'ext').attr('rel', 'noopener');
          accepted.push(decision);
        } else {
          unlink(r.it.a);
          rejected.push(decision);
        }
        await ctx.log(`Link ${r.ok ? 'kept' : 'removed (text kept)'}: “${r.it.phrase}” → ${r.it.url} — ${r.reason}`, r.ok ? 'info' : 'debug');
      }
      const notes = items.length === 0 ? ['ChatGPT put no source links into the article.'] : accepted.length === 0 ? [`None of the article’s ${items.length} source links passed the check; the article was kept without external links.`] : [];
      return {
        outcome: 'completed',
        outputHtml: $('body').html() ?? body,
        data: { checked: items.length, accepted, rejected, warnings: [], notes },
        message: `${accepted.length} of ${items.length} source link(s) kept${rejected.length ? `, ${rejected.length} turned into text` : ''}`,
      };
    },
  });
}

// ------------------------------------------------------------- INTERNAL_LINKS

export interface InternalLinkData {
  /** The end line (“Also read: …”): the previous article of the website, else the most related post. */
  line: string | null;
  url: string | null;
  title: string | null;
  reason: string | null;
  /**
   * The related article in the middle (owner request 2026-11-15): on a word of the article (`anchor`), else a line
   * between two sections. Absent in tasks linked before.
   */
  related?: { line: string; url: string; title: string; reason: string; anchor: string | null; placement: 'word' | 'line' } | null;
  /** Word links of tasks linked before 2026-11-15 (up to 2); empty now. */
  contextual: { anchor: string; url: string; title: string }[];
  candidates: { title: string; url: string; score: number; related: boolean; reasons: string[] }[];
  index: { via: string; active: number; refreshed: boolean } | null;
  removedByOwner?: boolean;
  relatedRemovedByOwner?: boolean;
  /** The two switches as this article had them (Settings → SEO, or the website's own settings). */
  switches?: { previous: boolean; related: boolean };
  /** Which post the end line links (website → Settings → End line links to); missing before 2026-12-18 (previous). */
  endTarget?: 'previous' | 'related' | 'random';
  /** Need the owner's attention (they become review reasons). */
  warnings: string[];
  /** Informational (shown, but do not block completion). */
  notes: string[];
}

type Override = { mode: 'none' } | { mode: 'url'; url: string; title?: string; anchor?: string } | undefined;

/** The article this app wrote before for the same website: the previous keyword of its workflow, else by creation time. */
async function previousArticle(ctx: PipelineContext) {
  const usable = { status: { notIn: ['FAILED', 'CANCELLED'] }, legacy: false, websiteId: ctx.task.websiteId, id: { not: ctx.taskId } };
  const slot = await db.workflowKeyword.findFirst({ where: { taskId: ctx.taskId } });
  if (slot) {
    const before = await db.workflowKeyword.findMany({ where: { workflowId: slot.workflowId, position: { lt: slot.position }, taskId: { not: null } }, orderBy: { position: 'desc' }, take: 5 });
    for (const k of before) {
      const task = await db.articleTask.findFirst({ where: { ...usable, id: k.taskId! } });
      if (task) return task;
    }
  }
  return db.articleTask.findFirst({ where: { ...usable, createdAt: { lt: ctx.task.createdAt } }, orderBy: { createdAt: 'desc' } });
}

export function internalLinks(manifest: StageManifest): PipelineStage {
  return bind(manifest, {
    shouldRun: (ctx) => ctx.config.internalLinks && (ctx.config.previousArticleLink !== false || ctx.config.relatedArticleLink !== false),
    run: async (ctx) => {
      const site = await db.website.findUniqueOrThrow({ where: { id: ctx.task.websiteId } });
      const settings = await getSettings();
      const options = parseJson<Record<string, unknown>>(ctx.task.options, {});
      const override = options.internalLinkOverride as Override;
      const relatedOverride = options.relatedLinkOverride as Override;
      const lineText = site.internalLinkLine || (site.language === 'de' ? 'Das könnte Ihnen gefallen:' : 'Also read:');
      const warnings: string[] = [];
      const notes: string[] = [];
      // Owner request 2026-11-15: two links, each with its own switch (Settings → SEO, or the website's own settings).
      const wantLine = ctx.config.previousArticleLink !== false && override?.mode !== 'none';
      const wantRelated = ctx.config.relatedArticleLink !== false && relatedOverride?.mode !== 'none';
      const removed = {
        switches: { previous: ctx.config.previousArticleLink !== false, related: ctx.config.relatedArticleLink !== false },
        endTarget: ctx.config.endLinkTarget ?? 'previous',
        ...(override?.mode === 'none' ? { removedByOwner: true } : {}),
        ...(relatedOverride?.mode === 'none' ? { relatedRemovedByOwner: true } : {}),
      };
      const empty: InternalLinkData = { line: null, url: null, title: null, reason: null, related: null, contextual: [], candidates: [], index: null, warnings, notes, ...removed };
      if (!wantLine && !wantRelated) return { outcome: 'completed', data: empty, message: override?.mode === 'none' || relatedOverride?.mode === 'none' ? 'Internal links removed by the owner' : 'No internal link (both are off for this website)' };

      let index: InternalLinkData['index'] = null;
      try {
        await ctx.progress('Refreshing the internal link index…');
        const r = await refreshLinkIndex(site);
        index = { via: r.via, active: r.active, refreshed: r.refreshed };
        if (r.warning) notes.push(r.warning);
      } catch (error) {
        notes.push(`Internal link index not refreshed: ${(error as Error).message}`);
      }
      const rows = await db.linkTarget.findMany({ where: { websiteId: site.id, status: 'ACTIVE' } });
      const targets: (TargetLike & { row: (typeof rows)[number] })[] = rows.map((r) => ({ id: r.id, wpPostId: r.wpPostId, url: r.url, title: r.title, slug: r.slug, categoryIds: parseJson<number[]>(r.categoryIds, []), keyword: r.keyword, excerpt: r.excerpt, publishedAt: r.publishedAt, row: r }));
      const ranked = rankTargets(
        { keyword: ctx.task.keyword, secondary: stringArray(ctx.task.secondaryKeywords), title: ctx.task.selectedTitle, categoryExternalId: ctx.task.categoryExternalId, ownPostId: ctx.task.wpPostId },
        targets,
      );
      const host = new URL(site.publicUrl).hostname;
      const sameHost = (url: string) => {
        try {
          return new URL(url).hostname.replace(/^www\./, '') === host.replace(/^www\./, '');
        } catch {
          return false;
        }
      };
      const check = async (url: string): Promise<{ ok: boolean; finalUrl: string; note: string }> => {
        try {
          const res = await safeFetch(url, { trustedHosts: [host], timeoutMs: settings.advanced.linkCheckTimeoutSec * 1000, maxBytes: 3_000_000 });
          const finalHost = new URL(res.finalUrl).hostname;
          if (finalHost !== host && finalHost.replace(/^www\./, '') !== host.replace(/^www\./, '')) return { ok: false, finalUrl: res.finalUrl, note: `redirects off-site to ${finalHost}` };
          return res.status >= 200 && res.status < 300 ? { ok: true, finalUrl: res.finalUrl, note: 'reachable' } : { ok: false, finalUrl: res.finalUrl, note: `HTTP ${res.status}` };
        } catch (error) {
          return { ok: false, finalUrl: url, note: (error as Error).message };
        }
      };
      const remember = (t: (typeof targets)[number], v: { ok: boolean; finalUrl: string; note: string }) =>
        db.linkTarget.update({ where: { id: t.id }, data: { lastCheckedAt: new Date(), checkNote: v.note, ...(v.ok ? (v.finalUrl !== t.url ? { url: v.finalUrl } : {}) : /HTTP 4(04|10)/.test(v.note) ? { status: 'BROKEN' } : {}) } });

      // ---- The end line. Website → Settings → “End line links to” (owner request 2026-12-18): the previous article (as
      // in the owner's earlier tool), the most related post (a random one when none is related) or a random post. There
      // is always a link when a post of the website answers: the other ways are tried after the chosen one.
      const endTarget = removed.endTarget;
      let chosen: { url: string; title: string; reason: string; id?: string } | null = null;
      const tried = new Set<string>();
      const tryTargets = async (options: { r: (typeof ranked)[number]; reason: string }[], max: number) => {
        let checked = 0;
        for (const option of options) {
          if (chosen || checked >= max) return;
          const t = option.r.target as (typeof targets)[number];
          if (tried.has(t.id)) continue;
          tried.add(t.id);
          checked++;
          const v = await check(t.url);
          await remember(t, v);
          if (v.ok) chosen = { url: v.finalUrl, title: t.title, reason: option.reason, id: t.id };
          else notes.push(`Skipped internal link candidate “${t.title}”: ${v.note}.`);
        }
      };
      if (wantLine && override?.mode === 'url') {
        const v = sameHost(override.url) ? await check(override.url) : { ok: false, finalUrl: override.url, note: 'not a URL of this website' };
        if (v.ok) chosen = { url: v.finalUrl, title: override.title ?? ranked.find((r) => r.target.url === override.url)?.target.title ?? override.url, reason: 'chosen by the owner' };
        else warnings.push(`The chosen internal link ${override.url} was not used: ${v.note}.`);
      }
      if (wantLine && !chosen && endTarget === 'related') {
        await tryTargets(
          ranked.filter((r) => r.related).map((r) => ({ r, reason: `most related (${r.reasons.join('; ') || 'topic match'})` })),
          6,
        );
        if (!chosen && ranked.length)
          notes.push(
            ranked.some((r) => r.related)
              ? 'No related post of this website opened, so the end line links a random post (End line links to: a related article).'
              : 'No published post of this website is related to this article, so the end line links a random post (End line links to: a related article).',
          );
      }
      if (wantLine && !chosen && (endTarget === 'related' || endTarget === 'random')) {
        const why = endTarget === 'random' ? 'random post of this website (End line links to: a random article)' : 'random post of this website (no related post found)';
        // By the post ids in a fixed order, shuffled with this article's own seed: the same post when the stage runs again.
        const byId = [...ranked].sort((a, b) => a.target.wpPostId - b.target.wpPostId);
        await tryTargets(randomOrder(byId, seededRandom(ctx.taskId)).map((r) => ({ r, reason: why })), 10);
      }
      if (wantLine && !chosen) {
        const prev = await previousArticle(ctx);
        if (prev) {
          const title = prev.selectedTitle ?? prev.seoTitle ?? prev.keyword;
          const found = previousArticleTarget({ title, wpPostId: prev.wpPostId, slug: prev.wpSlug ?? prev.slug ?? makeSlug(prev.keyword, prev.language) }, targets, site.publicUrl);
          if (found) {
            const v = await check(found.url);
            if (v.ok) chosen = { url: v.finalUrl, title: found.target?.title ?? title, reason: `previous article of this website (“${title}”)`, id: found.target?.id };
            // A planned address only for an article that has (or will still get) a WordPress post.
            else if (found.planned && prev.wpPostStatus !== 'publish' && (prev.wpPostId || !['COMPLETED', 'NEEDS_REVIEW'].includes(prev.status))) {
              chosen = { url: found.url, title, reason: `previous article of this website (“${title}”), not published yet: its planned address; the link works once that article is published` };
              notes.push(`The internal-link line points to the previous article “${title}”, which is not published yet (${found.url}). It works once that article is published with this address.`);
            } else notes.push(`The previous article “${title}” was not linked (${v.note}); the most related post was linked instead.`);
          } else notes.push(`The previous article “${title}” is not published and its address cannot be predicted (this site's posts do not use /<slug>/ addresses); the most related post was linked instead.`);
        }
      }
      if (wantLine && !chosen) {
        const plan = chooseLineTarget(ranked);
        await tryTargets(
          (plan?.order ?? []).map((option) => ({
            r: option.choice,
            reason: option.reason === 'related' ? `most related (${option.choice.reasons.join('; ') || 'topic match'})` : option.reason === 'previous' ? 'previous article (no closely related post)' : 'latest post (no related or previous article)',
          })),
          6,
        );
      }
      if (wantLine && !chosen) {
        if (targets.length) warnings.push('No published post of this website could be verified for the internal-link line (all candidates failed).');
        else notes.push(`${site.name} has no published posts to link to yet (first article?). The internal-link line was left out.`);
      }

      // ---- The related article, in the middle: on a word of the article, else a line between two sections.
      type Suggestion = { targetId: string | null; url: string; title: string; kind: string; anchor: string | null; score: number; reasons: string[]; status: string; note: string | null };
      const suggestions: Suggestion[] = [];
      if (chosen) {
        const r = ranked.find((x) => x.target.id === chosen!.id);
        suggestions.push({ targetId: chosen.id ?? null, url: chosen.url, title: chosen.title, kind: 'LINE', anchor: null, score: r?.score ?? 0, reasons: r?.reasons ?? [], status: 'SELECTED', note: chosen.reason });
      }
      const bare = (u: string) => u.replace(/\/+$/, '');
      const isLine = (url: string, id?: string | null) => Boolean(chosen && ((id && id === chosen.id) || bare(url) === bare(chosen.url)));
      const text = placeableText(ctx.task.bodyHtml ?? '');
      const avoid = ctx.task.focusKeyword ?? ctx.task.keyword;
      const placeOn = (target: Pick<TargetLike, 'keyword' | 'title'>, wanted?: string): string | null => {
        if (wanted) {
          const own = findPhrase(text, wanted);
          if (own) return own;
          notes.push(`“${wanted}” is not in the article text (outside headings and links), so the related link was added as a line in the middle.`);
          return null;
        }
        return findRelatedAnchor(text, target, avoid);
      };
      let related: InternalLinkData['related'] = null;
      if (wantRelated && relatedOverride?.mode === 'url') {
        const v = !sameHost(relatedOverride.url) ? { ok: false, finalUrl: relatedOverride.url, note: 'not a URL of this website' } : isLine(relatedOverride.url) ? { ok: false, finalUrl: relatedOverride.url, note: 'it is already the end line' } : await check(relatedOverride.url);
        if (v.ok) {
          const known = ranked.find((r) => bare(r.target.url) === bare(relatedOverride.url))?.target;
          const title = relatedOverride.title ?? known?.title ?? relatedOverride.url;
          const anchor = placeOn({ keyword: known?.keyword ?? null, title }, relatedOverride.anchor?.trim() || undefined);
          related = { line: lineText, url: v.finalUrl, title, reason: 'chosen by the owner', anchor, placement: anchor ? 'word' : 'line' };
        } else warnings.push(`The chosen related link ${relatedOverride.url} was not used: ${v.note}.`);
      }
      if (wantRelated && !related) {
        // The closely related posts first, then posts of the same category; never the end line's post.
        const sameCategory = (r: (typeof ranked)[number]) => Boolean(ctx.task.categoryExternalId && r.target.categoryIds.includes(ctx.task.categoryExternalId));
        const pool = [...ranked.filter((r) => r.related), ...ranked.filter((r) => !r.related && sameCategory(r))].filter((r) => !isLine(r.target.url, r.target.id));
        let tried = 0;
        for (const r of pool) {
          const t = r.target as (typeof targets)[number];
          if (related) {
            if (r.related) suggestions.push({ targetId: t.id, url: t.url, title: t.title, kind: 'RELATED', anchor: null, score: r.score, reasons: r.reasons, status: 'PROPOSED', note: 'not used: one related link per article' });
            continue;
          }
          if (tried >= 6) break;
          tried++;
          const v = await check(t.url);
          await remember(t, v);
          if (!v.ok) {
            suggestions.push({ targetId: t.id, url: t.url, title: t.title, kind: 'RELATED', anchor: null, score: r.score, reasons: r.reasons, status: 'UNREACHABLE', note: v.note });
            continue;
          }
          const anchor = placeOn(t);
          related = { line: lineText, url: v.finalUrl, title: t.title, reason: r.related ? `most related (${r.reasons.join('; ') || 'topic match'})` : 'same category (no closely related post)', anchor, placement: anchor ? 'word' : 'line' };
        }
        if (!related) notes.push(pool.length ? 'No related post of this website could be verified for the related link.' : 'No related post of this website for the related link yet (none shares the topic or the category).');
      }
      if (related) {
        const r = ranked.find((x) => bare(x.target.url) === bare(related!.url));
        suggestions.push({ targetId: r?.target.id ?? null, url: related.url, title: related.title, kind: 'RELATED', anchor: related.anchor, score: r?.score ?? 0, reasons: r?.reasons ?? [], status: 'SELECTED', note: related.placement === 'word' ? `on the word “${related.anchor}”` : 'as a line in the middle of the article (no fitting word in the text)' });
      }
      for (const r of ranked.filter((x) => !x.related && !isLine(x.target.url, x.target.id) && (!related || bare(x.target.url) !== bare(related.url))).slice(0, 5)) suggestions.push({ targetId: r.target.id, url: r.target.url, title: r.target.title, kind: 'CANDIDATE', anchor: null, score: r.score, reasons: r.reasons, status: 'NOT_RELATED', note: null });
      await db.$transaction([
        db.suggestedInternalLink.deleteMany({ where: { taskId: ctx.taskId } }),
        db.suggestedInternalLink.createMany({ data: suggestions.slice(0, 40).map((x) => ({ ...x, taskId: ctx.taskId, websiteId: site.id, reasons: JSON.stringify(x.reasons) })) }),
      ]);
      const data: InternalLinkData = {
        line: chosen ? lineText : null,
        url: chosen?.url ?? null,
        title: chosen?.title ?? null,
        reason: chosen?.reason ?? null,
        related,
        contextual: [],
        candidates: ranked.slice(0, 8).map((r) => ({ title: r.target.title, url: r.target.url, score: r.score, related: r.related, reasons: r.reasons })),
        index,
        warnings,
        notes,
        ...removed,
      };
      const parts = [chosen ? `${lineText} ${chosen.title}` : '', related ? `related: ${related.title} (${related.placement === 'word' ? `on “${related.anchor}”` : 'line in the middle'})` : ''].filter(Boolean);
      return { outcome: 'completed', data, message: parts.length ? parts.join(' · ') : 'No internal link (see warnings)' };
    },
  });
}
