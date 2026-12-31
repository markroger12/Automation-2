import { celebrityCloudManifest, celebrityEditorManifest, celebrityInsightManifest, celebritySixpostsManifest, celebrityStoryManifest } from '@/modules/celebrity-pro/manifest';
import { parseCelebrityProArticle, researchProblem } from '@/modules/celebrity-pro/parsers';
import { regenerationPlan, type ModuleManifest } from '@/modules/types';
import { parseTitles } from '@/modules/celebrity-writer/parsers';
import { sameTitle } from '@/lib/content/markdown';
import { TransientError } from '@/lib/pipeline-errors';
import type { CelebrityProKey } from '@/lib/writers/celebrity-pro';
import type { PipelineContext, PipelineDefinition, PipelineStage, StageResult } from '../pipeline/types';
import { articleApproval, assembly, bind, duplicatePrecheck, finalizeTask, precheck, qualityGate, seoCheck, stageFrom, syncTaskVariables, waiting } from './common';
import { categoryStage } from './category';
import { articleLinkCheck, internalLinks } from './links';
import { imagesStage } from './images';
import { humanizeStage } from './humanize';
import { rankMath, verifiedComplete, wordpressDraft } from './wordpress';

async function rejectAndRetry(ctx: PipelineContext, responseId: string, reason: string): Promise<never> {
  await ctx.rejectResponse(responseId, reason);
  throw new TransientError(`${reason} A fresh prompt will be sent.`);
}

/** The research notes (Insight), the timeline (Story), the question cloud (Cloud) or the six key things (Sixposts): kept as the stage output for the article prompt. */
function researchStage(stageKey: 'RESEARCH' | 'TIMELINE' | 'QUESTIONS' | 'SIX_THINGS', waitingFor: string) {
  return {
    run: async (ctx: PipelineContext): Promise<StageResult> => {
      const res = await ctx.askChatGPT(stageKey);
      if (res.status === 'waiting') return waiting(`Waiting for ChatGPT: ${waitingFor}`);
      const problem = researchProblem(res.text);
      if (problem) return rejectAndRetry(ctx, res.responseId, problem);
      const sources = new Set((res.text.match(/https?:\/\/[^\s)\]>"']+/gi) ?? []).map((u) => u.replace(/[.,;]+$/, ''))).size;
      await ctx.updateTask({ researchNotes: res.text.slice(0, 20000) });
      return { outcome: 'completed', prompt: res.prompt, output: res.text, data: { sources, chars: res.text.length }, message: `${res.text.length} characters · ${sources} source link(s)` };
    },
  };
}

/** The whole article (Insight and Story: ARTICLE; Editor: DRAFT, then the final EDIT). */
function articleStage(moduleKey: CelebrityProKey, stageKey: string, waitingFor: string, final: boolean) {
  return {
    run: async (ctx: PipelineContext): Promise<StageResult> => {
      const res = await ctx.askChatGPT(stageKey);
      if (res.status === 'waiting') return waiting(`Waiting for ChatGPT: ${waitingFor}`);
      const title = ctx.task.selectedTitle ?? ctx.task.recommendedTitle;
      const parsed = parseCelebrityProArticle(res.text, ctx.task.language, title, moduleKey);
      if (parsed.problems.length) return rejectAndRetry(ctx, res.responseId, `The ${stageKey} answer is not in the required format (${parsed.problems.join(' ')}).`);
      // The Editor's draft is checked and kept; only the editor's pass becomes the article (and may lack the analysis yet).
      const warnings = final ? [...parsed.warnings] : parsed.warnings.filter((w) => !/analysis section/.test(w));
      if (final && parsed.h1 && title && !sameTitle(parsed.h1, title)) warnings.push(`ChatGPT's heading was “${parsed.h1}”; the post keeps the approved title “${title}”.`);
      if (final) {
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
      }
      return {
        outcome: 'completed',
        prompt: res.prompt,
        output: parsed.markdown,
        outputHtml: parsed.html,
        data: { seoTitle: parsed.seoTitle, metaDescription: parsed.metaDescription, slug: parsed.slug, words: parsed.words, bioRows: parsed.bioRows.length, faqs: parsed.faqs.length, analysisSection: parsed.analysisSection, warnings },
        message: `${parsed.words} words · Family Profile ${parsed.bioRows.length} rows · ${parsed.faqs.length} FAQs${parsed.analysisSection ? ` · “${parsed.analysisSection}”` : ''}`,
      };
    },
  };
}

function frameStages(manifest: ModuleManifest, own: PipelineStage[]): PipelineStage[] {
  const S = (key: string) => stageFrom(manifest.stages, key);
  return [
    precheck(S('PRECHECK')),
    duplicatePrecheck(S('DUPLICATE_PRECHECK')),
    bind(S('TITLES'), {
      run: async (ctx) => {
        const res = await ctx.askChatGPT('TITLES');
        if (res.status === 'waiting') return waiting('Waiting for ChatGPT: title ideas');
        const parsed = parseTitles(res.text);
        if (!parsed.recommended || parsed.options.length < 2) return rejectAndRetry(ctx, res.responseId, 'The TITLES answer had no parseable “Recommended Title:” line.');
        const auto = !ctx.config.manualTitleApproval;
        await ctx.updateTask({
          titleOptions: JSON.stringify(parsed.options),
          recommendedTitle: parsed.recommended,
          ...(auto && !ctx.task.titleApprovedAt ? { selectedTitle: parsed.recommended, titleApprovedAt: new Date() } : {}),
        });
        return { outcome: 'completed', prompt: res.prompt, output: res.text, data: parsed, message: `${parsed.options.length} titles; recommended “${parsed.recommended}”` };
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
    ...own,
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
}

function definition(manifest: ModuleManifest, own: PipelineStage[], finalStage: string, extraVariables: (ctx: PipelineContext) => Record<string, string>): PipelineDefinition {
  const stages = frameStages(manifest, own);
  return {
    moduleKey: manifest.key,
    manifest,
    stages: manifest.stages.map((m) => {
      const impl = stages.find((s) => s.key === m.key);
      if (!impl) throw new Error(`${manifest.name} pipeline has no implementation for ${m.key}`);
      return impl;
    }),
    regenerationPlan: (stageKey) => regenerationPlan(manifest, stageKey),
    variables: (ctx, extra = {}) => ({ ...syncTaskVariables(ctx), ...extraVariables(ctx), final_article: ctx.stageOutput(finalStage) ?? '', ...extra }),
    contextPrimer: async (ctx) =>
      [
        'Context from earlier steps of THIS article (same subject). Use only these facts; do not add new claims.',
        `Primary keyword: ${ctx.task.keyword}`,
        ctx.task.selectedTitle ? `Approved title: ${ctx.task.selectedTitle}` : '',
        ctx.stageOutput(finalStage) ? `Current article (verbatim excerpt):\n${(ctx.stageOutput(finalStage) ?? '').slice(0, 8000)}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    finalize: finalizeTask,
  };
}

const S = (manifest: ModuleManifest, key: string) => stageFrom(manifest.stages, key);

/** Celebrity Insight Writer: research notes, then the article with analysis. */
export const celebrityInsightPipeline = definition(
  celebrityInsightManifest,
  [bind(S(celebrityInsightManifest, 'RESEARCH'), researchStage('RESEARCH', 'research notes')), bind(S(celebrityInsightManifest, 'ARTICLE'), articleStage('celebrity-insight-writer', 'ARTICLE', 'article with analysis', true))],
  'ARTICLE',
  (ctx) => ({ research_notes: ctx.stageOutput('RESEARCH') ?? '' }),
);

/** Celebrity Story Writer: a dated timeline, then the story in chapters. */
export const celebrityStoryPipeline = definition(
  celebrityStoryManifest,
  [bind(S(celebrityStoryManifest, 'TIMELINE'), researchStage('TIMELINE', 'timeline research')), bind(S(celebrityStoryManifest, 'ARTICLE'), articleStage('celebrity-story-writer', 'ARTICLE', 'story article', true))],
  'ARTICLE',
  (ctx) => ({ timeline: ctx.stageOutput('TIMELINE') ?? '' }),
);

/** Celebrity Editor Writer: a researched draft, then the senior editor's pass (the final article). */
export const celebrityEditorPipeline = definition(
  celebrityEditorManifest,
  [bind(S(celebrityEditorManifest, 'DRAFT'), articleStage('celebrity-editor-writer', 'DRAFT', 'first draft', false)), bind(S(celebrityEditorManifest, 'EDIT'), articleStage('celebrity-editor-writer', 'EDIT', 'editor’s pass', true))],
  'EDIT',
  (ctx) => ({ draft: ctx.stageOutput('DRAFT') ?? '' }),
);

/** Celebrity Cloud Writer (owner request 2026-12-31): the question cloud, then the answer-first article. */
export const celebrityCloudPipeline = definition(
  celebrityCloudManifest,
  [bind(S(celebrityCloudManifest, 'QUESTIONS'), researchStage('QUESTIONS', 'question cloud')), bind(S(celebrityCloudManifest, 'ARTICLE'), articleStage('celebrity-cloud-writer', 'ARTICLE', 'answer-first article', true))],
  'ARTICLE',
  (ctx) => ({ question_cloud: ctx.stageOutput('QUESTIONS') ?? '' }),
);

/** Celebrity Sixposts Writer (owner request 2026-12-31): the six key things, then the six-part article. */
export const celebritySixpostsPipeline = definition(
  celebritySixpostsManifest,
  [bind(S(celebritySixpostsManifest, 'SIX_THINGS'), researchStage('SIX_THINGS', 'six key things')), bind(S(celebritySixpostsManifest, 'ARTICLE'), articleStage('celebrity-sixposts-writer', 'ARTICLE', 'six-part article', true))],
  'ARTICLE',
  (ctx) => ({ six_things: ctx.stageOutput('SIX_THINGS') ?? '' }),
);

export const CELEBRITY_PRO_PIPELINES = [celebrityInsightPipeline, celebrityStoryPipeline, celebrityEditorPipeline, celebrityCloudPipeline, celebritySixpostsPipeline];
