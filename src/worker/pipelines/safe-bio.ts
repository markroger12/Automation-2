import { safeBioManifest } from '@/modules/safe-bio-writer/manifest';
import { regenerationPlan } from '@/modules/types';
import { parseTitles } from '@/modules/celebrity-writer/parsers';
import { applySafeGates, dossierForPrompt, noWebSearch, parseDossier, sourceHost, titleOverpromises, type Dossier, type DossierFact, type RejectedFact } from '@/modules/safe-bio-writer/dossier';
import { factCheckRewrote, parseSafeArticle, safeHeadings, splitFactCheck } from '@/modules/safe-bio-writer/parsers';
import { sameTitle } from '@/lib/content/markdown';
import { db } from '@/lib/db';
import { parseJson } from '@/lib/json';
import { FatalError, NeedsReviewError, TransientError } from '@/lib/pipeline-errors';
import type { PipelineContext, PipelineDefinition, PipelineStage } from '../pipeline/types';
import { articleApproval, assembly, bind, contentWords, duplicatePrecheck, finalizeTask, precheck, qualityGate, seoCheck, stageFrom, syncTaskVariables, waiting } from './common';
import { categoryStage } from './category';
import { articleLinkCheck, internalLinks } from './links';
import { imagesStage } from './images';
import { humanizeStage } from './humanize';
import { rankMath, verifiedComplete, wordpressDraft } from './wordpress';

const S = (key: string) => stageFrom(safeBioManifest.stages, key);

async function rejectAndRetry(ctx: PipelineContext, responseId: string, reason: string): Promise<never> {
  await ctx.rejectResponse(responseId, reason);
  throw new TransientError(`${reason} A fresh prompt will be sent.`);
}

/** The owner's “write anyway” reason for a stop (“Approve despite review reasons…” on the article page). */
export type SafeGate = 'one-site' | 'research';
function ownerOverride(ctx: PipelineContext, gate: SafeGate): string | null {
  const overrides = parseJson<{ safeOverrides?: Record<string, unknown> }>(ctx.task.options, {}).safeOverrides ?? {};
  const reason = overrides[gate];
  return typeof reason === 'string' && reason.trim() ? reason.trim() : null;
}

export const SAFE_STOP_PREFIX = 'Safe Bio Writer: ';
const NEXT_ACTION = 'Read why on the Research tab. Cancel this article, or press “Approve despite review reasons…” and give your reason to write it anyway.';
const NO_FACTS_ACTION = 'Press Retry to research again (in a new ChatGPT chat), or cancel this article. “Approve despite review reasons” cannot write an article without one sourced fact.';
export const NO_SEARCH_PREFIX = 'No web search: ';
const NO_SEARCH_ACTION =
  'ChatGPT answered from memory without searching the web, so its facts could not be checked against sources. Press Retry to send the research again, or cancel this article. (The prompt asks ChatGPT to search; whether it does is up to ChatGPT.)';

interface ResearchData {
  dossier: Dossier;
  usable: DossierFact[];
  rejected: RejectedFact[];
  sources: string[];
  stops: string[];
  promptDossier: string;
  override: string | null;
  warnings: string[];
}

/** The research as the owner reads it on the Research tab (facts with their sources, what was left out and why). */
function researchSummary(d: Dossier, usable: DossierFact[], rejected: RejectedFact[], stops: string[]): string {
  const lines = [
    `Person: ${d.name || '(not named)'}${d.relation ? ` — ${d.relation}` : ''} · status: ${d.status}${d.statusReason ? ` (${d.statusReason})` : ''} · identity confirmed: ${d.identityConfirmed ? 'yes' : 'no'}`,
    `Verdict: ${d.verdict}${d.verdictReason ? ` — ${d.verdictReason}` : ''}`,
    stops.length ? `Stops: ${stops.join(' ')}` : 'Stops: none — the article may be written.',
    '',
    `Facts the article may use (${usable.length}):`,
    ...usable.map((f) => `- [${f.type}] ${f.fact} — ${f.outlet || sourceHost(f.sourceUrl) || ''}${f.date ? ` (${f.date})` : ''}: ${f.sourceUrl}`),
    '',
    `Left out (${rejected.length}):`,
    ...rejected.map((r) => `- ${r.fact} — ${r.reason}${r.sourceUrl ? ` (${r.sourceUrl})` : ''}`),
    '',
    `Not publicly documented: ${d.notDocumented.join('; ') || '—'}`,
    `Unique facts: ${d.uniqueFacts.join('; ') || '—'}`,
    ...(d.conflicts.length ? ['', 'Conflicts:', ...d.conflicts.map((c) => `- ${c.topic}: ${c.versions.map((v) => `${v.says} (${v.sourceUrl})`).join(' / ')}`)] : []),
    ...(d.errorsElsewhere.length ? ['', 'Errors other sites repeat:', ...d.errorsElsewhere.map((e) => `- ${e.claim}${e.where ? ` (${e.where})` : ''}`)] : []),
    ...(d.privacyFlags.length ? ['', `Privacy flags: ${d.privacyFlags.join('; ')}`] : []),
  ];
  return lines.join('\n');
}

const research = (ctx: PipelineContext) => ctx.stageJson<ResearchData>('RESEARCH_DOSSIER');

/** The article as the fact check gets it: the SEO lines, the title and the Markdown of the ARTICLE step. */
function articleForCheck(ctx: PipelineContext): string {
  const md = ctx.stageOutput('ARTICLE');
  if (!md) return '';
  const t = ctx.task;
  const title = t.selectedTitle ?? t.recommendedTitle ?? t.keyword;
  return [`SEO Title: ${t.seoTitle ?? title}`, `Meta Description: ${t.metaDescription ?? ''}`, `URL Slug: ${t.slug ?? ''}`, '', `# ${title}`, '', md].join('\n');
}

const HIGH_IMPACT = ['birth', 'family', 'death', 'money'];

const stages: PipelineStage[] = [
  precheck(S('PRECHECK')),
  duplicatePrecheck(S('DUPLICATE_PRECHECK')),
  bind(S('ONE_SITE'), {
    run: async (ctx) => {
      // Owner report research: Google lists “creating multiple sites with the intent of hiding the scaled nature of the
      // content” as scaled content abuse. One person is written on one of the owner's websites.
      const t = ctx.task;
      const tasks = await db.articleTask.findMany({
        where: { normalizedKeyword: t.normalizedKeyword, id: { not: t.id }, websiteId: { not: t.websiteId }, status: { notIn: ['CANCELLED', 'FAILED'] } },
        select: { id: true, status: true, website: { select: { name: true } } },
        take: 10,
      });
      const words = contentWords(t.keyword);
      const posts =
        words.length >= 2
          ? (await db.linkTarget.findMany({ where: { websiteId: { not: t.websiteId }, status: 'ACTIVE' }, select: { title: true, url: true, website: { select: { name: true } } }, take: 20000 }))
              .filter((p) => {
                const tw = new Set(contentWords(p.title));
                return words.every((w) => tw.has(w));
              })
              .slice(0, 5)
          : [];
      const where = [...new Set([...tasks.map((o) => o.website.name), ...posts.map((p) => p.website.name)])];
      if (!where.length) return { outcome: 'completed', data: { others: [] }, message: 'No other website of yours has this person' };
      const override = ownerOverride(ctx, 'one-site');
      const stop = `“${t.keyword}” already has an article on your other website${where.length > 1 ? 's' : ''} ${where.join(', ')}. Writing the same person on several of your websites is what Google calls hiding scaled content.`;
      if (override) return { outcome: 'completed', data: { others: where, override, warnings: [`Written anyway by the owner (${override}): ${stop}`] }, message: `Also on ${where.join(', ')} — written anyway (your reason)` };
      throw new NeedsReviewError(stop, [`${SAFE_STOP_PREFIX}${stop}`, ...posts.map((p) => `Published on ${p.website.name}: “${p.title}” (${p.url})`)], NEXT_ACTION);
    },
  }),
  bind(S('RESEARCH_DOSSIER'), {
    run: async (ctx) => {
      // Each research prompt opens a new chat. Owner request 2026-12-31: “why does the tool select Web search in
      // ChatGPT? Just send the prompt.” The prompt is sent as it is (no Web search tool chosen, as from 2026-12-29 to
      // 2026-12-31); it still asks ChatGPT to search, and an answer that says no search ran is asked again below.
      const res = await ctx.askChatGPT('RESEARCH_DOSSIER', {}, { newChat: true });
      if (res.status === 'waiting') return waiting('Waiting for ChatGPT: research with sources');
      const dossier = parseDossier(res.text);
      if (!dossier) return rejectAndRetry(ctx, res.responseId, 'The research answer had no readable fact sheet (the JSON block).');
      const noSearch = noWebSearch(dossier, res.text);
      if (noSearch) {
        // Never a reason to stop for the owner while ChatGPT may still search: the answer is put aside (Retry and the
        // next try send the research again) and asked again in a new chat, up to the retry setting.
        await ctx.rejectResponse(res.responseId, `${NO_SEARCH_PREFIX}${noSearch}`);
        if (ctx.stage.attempts <= ctx.config.retryAttempts) throw new TransientError(`${noSearch} The research is sent again in a new ChatGPT chat.`);
        throw new FatalError(`ChatGPT did not search the web for this person (${ctx.stage.attempts} tries, each in a new chat). ${noSearch}`, NO_SEARCH_ACTION);
      }
      const gate = applySafeGates(dossier);
      const summary = researchSummary(dossier, gate.usable, gate.rejected, gate.stops);
      // The research is a side chat; a chat saved by an earlier research (before 2026-12-29 it became the article's
      // chat) holds that older answer, so the titles and the article start a new chat.
      await ctx.updateTask({ researchNotes: summary, ...(ctx.task.conversationUrl ? { conversationUrl: null } : {}) });
      const override = gate.minor || gate.empty ? null : ownerOverride(ctx, 'research');
      if (gate.stops.length && !override) {
        throw new NeedsReviewError(
          `Not written: ${gate.stops.join(' ')}`,
          gate.stops.map((s) => `${SAFE_STOP_PREFIX}${s}`),
          gate.minor ? 'The Safe Bio Writer never writes about children. Cancel this article.' : gate.empty ? NO_FACTS_ACTION : NEXT_ACTION,
        );
      }
      const data: ResearchData = {
        dossier,
        usable: gate.usable,
        rejected: gate.rejected,
        sources: gate.sources,
        stops: gate.stops,
        promptDossier: dossierForPrompt(dossier, gate),
        override,
        warnings: override && gate.stops.length ? [`Written anyway by the owner (${override}): ${gate.stops.join(' ')}`] : [],
      };
      return {
        outcome: 'completed',
        prompt: res.prompt,
        output: summary,
        data,
        message: `${gate.usable.length} sourced fact(s) from ${gate.sources.length} website(s) · verdict ${dossier.verdict}${gate.rejected.length ? ` · ${gate.rejected.length} left out` : ''}`,
      };
    },
  }),
  bind(S('TITLES'), {
    run: async (ctx) => {
      const res = await ctx.askChatGPT('TITLES');
      if (res.status === 'waiting') return waiting('Waiting for ChatGPT: title ideas');
      const parsed = parseTitles(res.text);
      const usable = research(ctx)?.usable ?? [];
      const dropped = parsed.options.map((title) => ({ title, claim: titleOverpromises(title, usable) })).filter((d) => d.claim);
      const options = parsed.options.filter((title) => !dropped.some((d) => d.title === title));
      if (!parsed.recommended && !options.length) return rejectAndRetry(ctx, res.responseId, 'The TITLES answer had no parseable “Recommended Title:” line.');
      if (!options.length) return rejectAndRetry(ctx, res.responseId, `Every title promised a fact the research did not confirm (${[...new Set(dropped.map((d) => d.claim))].join(', ')}).`);
      const recommended = parsed.recommended && options.includes(parsed.recommended) ? parsed.recommended : options[0];
      const auto = !ctx.config.manualTitleApproval;
      await ctx.updateTask({
        titleOptions: JSON.stringify(options),
        recommendedTitle: recommended,
        ...(auto && !ctx.task.titleApprovedAt ? { selectedTitle: recommended, titleApprovedAt: new Date() } : {}),
      });
      const notes = dropped.map((d) => `Title left out (it promises ${d.claim}, which the research did not confirm): “${d.title}”`);
      return { outcome: 'completed', prompt: res.prompt, output: res.text, data: { options, recommended, dropped: dropped.map((d) => d.title), notes }, message: `${options.length} titles; recommended “${recommended}”${dropped.length ? ` · ${dropped.length} left out (unconfirmed promises)` : ''}` };
    },
  }),
  bind(S('TITLE_APPROVAL'), {
    run: async (ctx) => {
      if (ctx.config.manualTitleApproval && !ctx.task.titleApprovedAt) {
        return { outcome: 'paused', status: 'AWAITING_TITLE_APPROVAL', message: 'Waiting for your title approval.', nextAction: 'Open the Titles tab, choose or edit a title, then approve it.' };
      }
      if (!ctx.task.selectedTitle) await ctx.updateTask({ selectedTitle: ctx.task.recommendedTitle, titleApprovedAt: ctx.task.titleApprovedAt ?? new Date() });
      return { outcome: 'completed', message: `Title: “${ctx.task.selectedTitle ?? ctx.task.recommendedTitle}”` };
    },
  }),
  bind(S('CATEGORY'), categoryStage),
  bind(S('ARTICLE'), {
    run: async (ctx) => {
      const res = await ctx.askChatGPT('ARTICLE');
      if (res.status === 'waiting') return waiting('Waiting for ChatGPT: article from the fact sheet');
      const title = ctx.task.selectedTitle ?? ctx.task.recommendedTitle;
      const parsed = parseSafeArticle(res.text, ctx.task.language, title);
      if (parsed.problems.length) return rejectAndRetry(ctx, res.responseId, `The ARTICLE answer is not usable (${parsed.problems.join(' ')}).`);
      const warnings = [...parsed.warnings];
      if (parsed.h1 && title && !sameTitle(parsed.h1, title)) warnings.push(`ChatGPT's heading was “${parsed.h1}”; the post keeps the approved title “${title}”.`);
      await ctx.updateTask({
        bodyHtml: parsed.html,
        seoTitle: parsed.seoTitle,
        metaDescription: parsed.metaDescription,
        slug: parsed.slug,
        quickBio: JSON.stringify(parsed.bioRows),
        quickBioHtml: parsed.bioHtml,
        faqs: JSON.stringify(parsed.faqs),
        focusKeyword: ctx.task.keyword,
      });
      return {
        outcome: 'completed',
        prompt: res.prompt,
        output: parsed.markdown,
        outputHtml: parsed.html,
        data: { seoTitle: parsed.seoTitle, metaDescription: parsed.metaDescription, slug: parsed.slug, words: parsed.words, bioRows: parsed.bioRows.length, faqs: parsed.faqs.length, sources: parsed.sources, warnings },
        message: `${parsed.words} words · ${parsed.sources} source(s)${parsed.bioRows.length ? ` · facts table ${parsed.bioRows.length} rows` : ''}${parsed.faqs.length ? ` · ${parsed.faqs.length} FAQs` : ''}`,
      };
    },
  }),
  bind(S('FACT_CHECK'), {
    run: async (ctx) => {
      // A new chat: the checker has not written the article and does not defend it.
      const res = await ctx.askChatGPT('FACT_CHECK', {}, { newChat: true });
      if (res.status === 'waiting') return waiting('Waiting for ChatGPT: fact check in a new chat');
      const { article, report } = splitFactCheck(res.text);
      if (!report) return rejectAndRetry(ctx, res.responseId, 'The fact check had no report (the JSON block at the end).');
      const title = ctx.task.selectedTitle ?? ctx.task.recommendedTitle;
      const parsed = parseSafeArticle(article, ctx.task.language, title);
      if (parsed.problems.length) return rejectAndRetry(ctx, res.responseId, `The checked article is not usable (${parsed.problems.join(' ')}).`);
      const before = ctx.stages.get('ARTICLE')?.outputHtml ?? ctx.task.bodyHtml ?? '';
      const rewrote = factCheckRewrote(before, parsed.html);
      if (rewrote) return rejectAndRetry(ctx, res.responseId, `The fact check may only remove or correct, but ${rewrote}.`);
      const hardStops = report.unresolved.filter((u) => HIGH_IMPACT.includes(u.type)).map((u) => `Unverified ${u.type} claim (${u.problem || 'unsupported'}): “${u.sentence.slice(0, 200)}”`);
      const articleWarnings = ctx.stageJson<{ warnings?: string[] }>('ARTICLE')?.warnings ?? [];
      const warnings = [
        ...new Set([...articleWarnings, ...parsed.warnings]),
        ...report.unresolved.filter((u) => !HIGH_IMPACT.includes(u.type)).map((u) => `Unverified claim (${u.problem || 'unsupported'}): “${u.sentence.slice(0, 200)}”`),
      ];
      const beforeWords = ctx.stageJson<{ words?: number }>('ARTICLE')?.words ?? parsed.words;
      if (beforeWords > 0 && parsed.words < beforeWords * 0.6) warnings.push(`The fact check removed ${Math.round((1 - parsed.words / beforeWords) * 100)} % of the article: check that what is left is still worth publishing.`);
      await ctx.updateTask({
        bodyHtml: parsed.html,
        ...(parsed.seoTitle ? { seoTitle: parsed.seoTitle } : {}),
        ...(parsed.metaDescription ? { metaDescription: parsed.metaDescription } : {}),
        ...(parsed.slug ? { slug: parsed.slug } : {}),
        quickBio: JSON.stringify(parsed.bioRows),
        quickBioHtml: parsed.bioHtml,
        faqs: JSON.stringify(parsed.faqs),
      });
      return {
        outcome: 'completed',
        prompt: res.prompt,
        output: parsed.markdown,
        outputHtml: parsed.html,
        data: { removed: report.removed, corrected: report.corrected, unresolved: report.unresolved, hardStops, warnings, words: parsed.words },
        message: `${report.removed.length} removed · ${report.corrected.length} corrected${report.unresolved.length ? ` · ${report.unresolved.length} unresolved` : ''} · ${parsed.words} words`,
      };
    },
  }),
  articleLinkCheck(S('EXTERNAL_LINKS')),
  internalLinks(S('INTERNAL_LINKS')),
  imagesStage(S('IMAGES')),
  humanizeStage(S('HUMANIZE')),
  assembly(S('ASSEMBLY')),
  seoCheck(S('SEO_CHECK')),
  qualityGate(S('QUALITY_GATE')),
  articleApproval(S('ARTICLE_APPROVAL')),
  wordpressDraft(S('WORDPRESS_DRAFT')),
  rankMath(S('RANKMATH')),
  verifiedComplete(S('VERIFIED_COMPLETE')),
];

export const safeBioPipeline: PipelineDefinition = {
  moduleKey: 'safe-bio-writer',
  manifest: safeBioManifest,
  stages: safeBioManifest.stages.map((m) => {
    const impl = stages.find((s) => s.key === m.key);
    if (!impl) throw new Error(`Safe Bio pipeline has no implementation for ${m.key}`);
    return impl;
  }),
  regenerationPlan: (stageKey) => regenerationPlan(safeBioManifest, stageKey),
  variables: (ctx, extra = {}) => {
    const h = safeHeadings(ctx.task.language);
    return {
      ...syncTaskVariables(ctx),
      dossier: research(ctx)?.promptDossier ?? '',
      article: articleForCheck(ctx),
      facts_heading: h.facts,
      faq_heading: h.faq,
      sources_heading: h.sources,
      final_article: ctx.stageOutput('FACT_CHECK') ?? ctx.stageOutput('ARTICLE') ?? '',
      ...extra,
    };
  },
  contextPrimer: async (ctx) =>
    [
      'Context from earlier steps of THIS article (same subject). Use only these facts; do not add new claims.',
      `Primary keyword: ${ctx.task.keyword}`,
      ctx.task.selectedTitle ? `Approved title: ${ctx.task.selectedTitle}` : '',
      research(ctx) ? `Checked fact sheet (JSON):\n${research(ctx)!.promptDossier.slice(0, 12000)}` : '',
      ctx.stageOutput('ARTICLE') ? `Current article (verbatim excerpt):\n${(ctx.stageOutput('ARTICLE') ?? '').slice(0, 6000)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  finalize: finalizeTask,
};
