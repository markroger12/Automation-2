import { parseSeoBrief } from '@/lib/seo/intent';
import { z } from 'zod';
import { db } from '../db';
import { AppError } from '../errors';
import { audit } from '../audit';
import { parseJson, stringArray } from '../json';
import { sanitizeArticleHtml } from '../html/sanitize';
import { getManifest } from '@/modules/registry';
import { moduleDisplayName } from '../domain';
import { NO_FACTS_STOP } from '@/modules/safe-bio-writer/dossier';
import { regenerationPlan } from '@/modules/types';
import { ensureArticleRun } from './lifecycle';
import { runSeoChecks } from '../seo/checks';
import { getSettings, parseSiteOverrides } from '../settings';
import { effectiveTaskConfig, taskOptionsSchema, type EffectiveTaskConfig } from '../settings-schema';
import { expectedFaqCount, wordRangeFor } from '../writer-config';
import { contentHash as wpContentHash } from '@/wordpress/drafts';

async function loadTask(id: string) {
  const task = await db.articleTask.findUnique({ where: { id } });
  if (!task) throw new AppError(404, 'NOT_FOUND', 'Task not found.');
  if (task.legacy || !getManifest(task.moduleKey)) throw new AppError(409, 'RETIRED_WRITER', 'This task belongs to a retired writer and is read-only.');
  return task;
}

async function assertIdle(taskId: string) {
  const active = await db.queueJob.count({ where: { taskId, status: 'ACTIVE', queue: 'article' } });
  if (active) throw new AppError(409, 'BUSY', 'The worker is processing this task right now. Try again in a few seconds.');
}

export const approveTitleSchema = z.object({ title: z.string().trim().min(5, 'Title is too short').max(200, 'Title is too long') });

export async function approveTitle(taskId: string, raw: unknown) {
  const { title } = approveTitleSchema.parse(raw);
  const task = await loadTask(taskId);
  const research = await db.articleStage.findUnique({ where: { taskId_key: { taskId, key: 'RESEARCH' } } });
  const changed = task.selectedTitle !== title;
  await db.articleTask.update({ where: { id: taskId }, data: { selectedTitle: title, titleApprovedAt: new Date(), version: { increment: 1 } } });
  await audit('task.approve-title', 'ArticleTask', taskId, { title, changed });
  if (task.status === 'AWAITING_TITLE_APPROVAL') await ensureArticleRun(taskId, 'title-approved');
  return { ok: true, note: changed && research?.status === 'COMPLETED' ? 'Research and the article were written with the previous title. Regenerate from RESEARCH if needed.' : null };
}

export async function approveArticle(taskId: string) {
  const task = await loadTask(taskId);
  await db.articleTask.update({ where: { id: taskId }, data: { articleApprovedAt: new Date(), version: { increment: 1 } } });
  await audit('task.approve-article', 'ArticleTask', taskId, {});
  if (task.status === 'AWAITING_ARTICLE_APPROVAL') await ensureArticleRun(taskId, 'article-approved');
  return { ok: true };
}

export const overrideSchema = z.object({ reason: z.string().trim().min(3, 'Give a short reason').max(500) });

/** Owner accepts the current review reasons (audited); the gate is re-run with the override. */
/**
 * Owner report (Willie Beir: “approved 100 times, it is not approved”): a draft changed in WordPress after the app
 * saved it is not a quality reason. Approving cannot decide which version to keep, so it is refused with what to do.
 */
export const WORDPRESS_EDITS_RE = /has edits made in WordPress|edited in WordPress after the app saved it/;
export function heldForWordPressEdits(task: { status: string; message: string | null; reviewReasons: string }): boolean {
  return task.status === 'NEEDS_REVIEW' && (WORDPRESS_EDITS_RE.test(task.message ?? '') || parseJson<string[]>(task.reviewReasons, []).some((r) => WORDPRESS_EDITS_RE.test(r)));
}
const WORDPRESS_EDITS_CHOICE = 'Approving does not decide which version to keep. Choose “Keep the WordPress version” (the edits made in WordPress stay) or “Overwrite with the app version” on the article page.';

export async function overrideQuality(taskId: string, raw: unknown) {
  const { reason } = overrideSchema.parse(raw);
  const task = await loadTask(taskId);
  await assertIdle(taskId);
  if (heldForWordPressEdits(task)) throw new AppError(409, 'WORDPRESS_EDITS', `Draft #${task.wpPostId ?? ''} was changed in WordPress after the app saved it. ${WORDPRESS_EDITS_CHOICE}`);
  // Safe Bio Writer stops before writing (owner request 2026-12-20): the owner's reason lets that one stop pass; it is
  // never a general quality override (publish blocks from the fact check stay). A child is never written.
  const safe = await heldBySafeGate(taskId, task.moduleKey);
  if (safe) {
    if (safe.minor) throw new AppError(409, 'SAFE_CHILD', 'The Safe Bio Writer never writes about children (under 18). Cancel this article.');
    // Owner report 2026-12-29 (Fred Levy): written anyway from an empty fact sheet, ChatGPT only refused to write.
    if (safe.empty) throw new AppError(409, 'SAFE_NO_FACTS', 'The research has no fact with a source, so there is nothing to write the article from. Press Retry to research again (a new ChatGPT chat with Web search switched on), or cancel this article.');
    const opts = parseJson<Record<string, unknown>>(task.options, {});
    const safeOverrides = { ...((opts.safeOverrides as Record<string, string> | undefined) ?? {}), [safe.gate]: reason };
    await db.articleTask.update({ where: { id: taskId }, data: { options: JSON.stringify({ ...opts, safeOverrides }), status: 'QUEUED', message: 'Written anyway by the owner (reason recorded).', nextAction: null, reviewReasons: '[]' } });
    await db.articleStage.updateMany({ where: { taskId, key: safe.stage }, data: { status: 'PENDING', error: null } });
    await audit('task.safe-override', 'ArticleTask', taskId, { gate: safe.gate, reason });
    await ensureArticleRun(taskId, 'safe-override');
    return { ok: true };
  }
  // “Approve despite review reasons” on a task held by the duplicate pre-check allows the duplicate as well.
  const duplicate = await heldForDuplicate(taskId, task.reviewReasons);
  const options = { ...parseJson<Record<string, unknown>>(task.options, {}), qualityOverride: true, qualityOverrideReason: reason, ...(duplicate ? { allowDuplicate: true } : {}) };
  if (duplicate) await db.articleStage.updateMany({ where: { taskId, key: 'DUPLICATE_PRECHECK' }, data: { status: 'PENDING', error: null } });
  await db.articleTask.update({ where: { id: taskId }, data: { options: JSON.stringify(options), status: 'QUEUED', message: 'Owner approved despite review reasons.', nextAction: null } });
  await db.articleStage.updateMany({ where: { taskId, key: { in: ['QUALITY_GATE', 'VERIFIED_COMPLETE'] }, status: { in: ['FAILED', 'WAITING', 'COMPLETED'] } }, data: { status: 'PENDING', error: null } });
  await audit('task.quality-override', 'ArticleTask', taskId, { reason });
  await ensureArticleRun(taskId, 'quality-override');
  return { ok: true };
}

/**
 * “Approve selected” on the queue (owner request): gives each task the approval it is waiting for, as the article
 * page would. Title approval takes the chosen or recommended title; review approval needs the owner's reason
 * (audited); a same-site duplicate keyword is allowed. Anything else is not waiting for an approval.
 */
export async function approveWaiting(taskId: string, reason: string): Promise<'title' | 'article' | 'duplicate' | 'review'> {
  const task = await loadTask(taskId);
  if (task.legacy) throw new AppError(409, 'RETIRED_WRITER', 'Retired writer tasks are read-only.');
  if (task.status === 'AWAITING_TITLE_APPROVAL') {
    const title = task.selectedTitle ?? task.recommendedTitle;
    if (!title) throw new AppError(409, 'CONFLICT', 'No title to approve yet; open the article and choose one.');
    await approveTitle(taskId, { title });
    return 'title';
  }
  if (task.status === 'AWAITING_ARTICLE_APPROVAL') {
    await approveArticle(taskId);
    return 'article';
  }
  if (task.status === 'NEEDS_REVIEW') {
    if (await heldForDuplicate(taskId, task.reviewReasons)) {
      await allowDuplicate(taskId);
      return 'duplicate';
    }
    await overrideQuality(taskId, { reason });
    return 'review';
  }
  throw new AppError(409, 'CONFLICT', `not waiting for an approval (${task.status.toLowerCase().replace(/_/g, ' ')})`);
}

/**
 * Is the task held by the same-site duplicate pre-check? Its reasons read “Possible duplicate on this website: …”
 * (owner report: approving such a task did not continue, because only “Duplicate keyword …” was recognised and the
 * plain review approval left the pre-check holding it again).
 */
export async function heldForDuplicate(taskId: string, reviewReasons: string | null): Promise<boolean> {
  if (parseJson<string[]>(reviewReasons, []).some((r) => /^(Possible duplicate|Duplicate keyword)/.test(r))) return true;
  const stage = await db.articleStage.findUnique({ where: { taskId_key: { taskId, key: 'DUPLICATE_PRECHECK' } }, select: { status: true } });
  return stage?.status === 'FAILED';
}

/** A research stop without one sourced fact (stops written before 2026-12-29 name only “0 reliable source websites”). */
const researchHasNoFacts = (error: string): boolean => error.includes(NO_FACTS_STOP) || /\bOnly 0 reliable source website/.test(error);

/** Is a Safe Bio Writer task held before writing (one person, one website; or the research)? */
export async function heldBySafeGate(taskId: string, moduleKey: string): Promise<{ gate: 'one-site' | 'research'; stage: string; minor: boolean; empty: boolean } | null> {
  if (moduleKey !== 'safe-bio-writer') return null;
  const rows = await db.articleStage.findMany({ where: { taskId, key: { in: ['ONE_SITE', 'RESEARCH_DOSSIER'] }, status: 'FAILED' }, select: { key: true, error: true } });
  const row = rows.find((r) => r.key === 'ONE_SITE') ?? rows.find((r) => r.key === 'RESEARCH_DOSSIER');
  if (!row || !(row.error ?? '').trim()) return null;
  // Only a review stop (“Not written: …” / the other website), not a ChatGPT failure of that stage.
  if (row.key === 'RESEARCH_DOSSIER' && !/^Not written:/.test(row.error ?? '')) return null;
  return { gate: row.key === 'ONE_SITE' ? 'one-site' : 'research', stage: row.key, minor: /a child \(under 18\)/.test(row.error ?? ''), empty: row.key === 'RESEARCH_DOSSIER' && researchHasNoFacts(row.error ?? '') };
}

/** Owner confirms an intentional duplicate keyword on the same site. */
export async function allowDuplicate(taskId: string) {
  const task = await loadTask(taskId);
  await assertIdle(taskId);
  const options = { ...parseJson<Record<string, unknown>>(task.options, {}), allowDuplicate: true };
  await db.articleTask.update({ where: { id: taskId }, data: { options: JSON.stringify(options), status: 'QUEUED', message: 'Duplicate allowed by the owner.', nextAction: null, reviewReasons: '[]' } });
  await db.articleStage.updateMany({ where: { taskId, key: 'DUPLICATE_PRECHECK' }, data: { status: 'PENDING', error: null } });
  await audit('task.allow-duplicate', 'ArticleTask', taskId, {});
  await ensureArticleRun(taskId, 'allow-duplicate');
  return { ok: true };
}

/** Task fields cleared when a stage is regenerated (old values are kept as stage revisions). */
const REGEN_RESETS: Record<string, Record<string, unknown>> = {
  TITLES: { titleOptions: '[]', recommendedTitle: null, selectedTitle: null, titleApprovedAt: null },
  TITLE_APPROVAL: { titleApprovedAt: null },
  RESEARCH: { researchNotes: null },
  FINAL_ARTICLE: { bodyHtml: null },
  // Celebrity 2's ARTICLE answer also holds its Family Profile table and FAQs.
  ARTICLE: { bodyHtml: null, seoTitle: null, metaDescription: null, slug: null, quickBio: '[]', quickBioHtml: null, faqs: '[]' },
  FAQS: { faqs: '[]' },
  QUICK_BIO: { quickBio: '[]', quickBioHtml: null },
  ASSEMBLY: { assembledHtml: null },
  SEO_CHECK: { seoScore: null },
  ARTICLE_APPROVAL: { articleApprovedAt: null },
};

export async function regenerationPreview(taskId: string, stageKey: string) {
  const task = await loadTask(taskId);
  const manifest = getManifest(task.moduleKey)!;
  const stage = manifest.stages.find((s) => s.key === stageKey);
  if (!stage) throw new AppError(400, 'VALIDATION', `Unknown stage ${stageKey}.`);
  return { stage: stageKey, plan: regenerationPlan(manifest, stageKey) };
}

/**
 * Regenerate a stage and ONLY its genuine dependents (manifest dependency
 * graph). Previous outputs are preserved as ArticleStageRevision rows; owner
 * edits are kept as a revision too. Unaffected research/editorial work stays.
 */
export async function regenerateStage(taskId: string, stageKey: string, opts: { uploadsOnly?: boolean } = {}) {
  const task = await loadTask(taskId);
  await assertIdle(taskId);
  const manifest = getManifest(task.moduleKey)!;
  const stage = manifest.stages.find((s) => s.key === stageKey);
  if (!stage) throw new AppError(400, 'VALIDATION', `Unknown stage ${stageKey}.`);
  if (!stage.regenerable) throw new AppError(400, 'VALIDATION', `${stage.label} cannot be regenerated directly; regenerate an earlier stage.`);
  // Owner request (2026-12-07): “Use my photos only” — the images are made from the photos uploaded on the Images
  // tab alone: no ChatGPT image search or picture, no photos collected before. Places without a photo stay empty.
  if (opts.uploadsOnly) {
    if (stageKey !== 'IMAGES') throw new AppError(400, 'VALIDATION', 'Only the images can be made from your photos alone.');
    const uploads = await db.mediaAsset.count({ where: { taskId, role: 'UPLOAD', status: { not: 'REJECTED' } } });
    if (!uploads) throw new AppError(400, 'VALIDATION', 'Upload at least one photo on the Images tab first.');
  }
  const plan = regenerationPlan(manifest, stageKey);
  const rows = await db.articleStage.findMany({ where: { taskId, key: { in: plan } } });
  const resets: Record<string, unknown> = {};
  for (const row of rows) {
    if (row.output || row.outputHtml || row.outputJson) {
      await db.articleStageRevision.create({ data: { stageId: row.id, taskId, key: row.key, reason: `regenerate:${stageKey}`, prompt: row.prompt, output: row.output, outputHtml: row.outputHtml, outputJson: row.outputJson } });
    }
    await db.articleStage.update({
      where: { id: row.id },
      data: {
        status: 'PENDING',
        output: null,
        outputHtml: null,
        outputJson: null,
        error: null,
        message: opts.uploadsOnly && row.key === 'IMAGES' ? 'Regeneration requested (your photos only)' : `Regeneration requested (${stageKey})`,
        startedAt: null,
        completedAt: null,
        durationMs: null,
        privateState: JSON.stringify(opts.uploadsOnly && row.key === 'IMAGES' ? { regenerated: true, uploadsOnly: true } : { regenerated: true }),
      },
    });
    Object.assign(resets, REGEN_RESETS[row.key] ?? {});
  }
  if (task.editedHtml && plan.includes('ASSEMBLY')) {
    const asm = rows.find((r) => r.key === 'ASSEMBLY');
    if (asm) await db.articleStageRevision.create({ data: { stageId: asm.id, taskId, key: 'EDITOR', reason: `owner edits before regenerate:${stageKey}`, outputHtml: task.editedHtml } });
    resets.editedHtml = null;
    resets.editedAt = null;
  }
  await db.chatGPTResponse.updateMany({ where: { taskId, stageKey: { in: plan }, status: { in: ['COMPLETED', 'PENDING'] } }, data: { status: 'SUPERSEDED' } });
  await db.queueJob.updateMany({ where: { taskId, queue: 'chatgpt', status: 'WAITING' }, data: { status: 'CANCELLED', errorCode: 'SUPERSEDED' } });
  // New images follow today's photo check switch (owner report: an article made while it was off kept using collages).
  if (plan.includes('IMAGES') && task.configSnapshot !== '{}') {
    resets.configSnapshot = JSON.stringify({ ...parseJson<Record<string, unknown>>(task.configSnapshot, {}), celebrityPhotoReview: (await getSettings()).seo.celebrityPhotoReview });
  }
  await db.articleTask.update({
    where: { id: taskId },
    data: { ...resets, status: 'QUEUED', message: `Regenerating ${stage.label}${opts.uploadsOnly ? ' from your photos only' : ''} and ${plan.length - 1} dependent stage(s).`, nextAction: null, reviewReasons: '[]', verifiedCompleteAt: null, version: { increment: 1 } },
  });
  await audit('task.regenerate', 'ArticleTask', taskId, { stageKey, plan, ...(opts.uploadsOnly ? { uploadsOnly: true } : {}) });
  await ensureArticleRun(taskId, `regenerate:${stageKey}`);
  return { ok: true, plan };
}

/** A step that has run (finished, failed or skipped) can be regenerated, as on the article page's Stages tab. */
const RAN = ['COMPLETED', 'FAILED', 'SKIPPED'];

export interface RegenerableStep {
  key: string;
  label: string;
  description: string;
  /** Selected articles whose writer has this step. */
  has: number;
  /** Of those, the articles where it has run, so it can be regenerated now. */
  ready: number;
  /** Of those, the articles where it failed (the step the window suggests first). */
  failed: number;
  /** The steps that run again (this one and those that depend on it), by label, for the first writer with it. */
  plan: string[];
}

/**
 * The steps that can be regenerated for the selected articles (owner request 2026-12-26: “Regenerate” for many
 * articles at once on the Article Queue). Writers differ, so each step says how many of the articles have it and
 * how many have reached it.
 */
export async function regenerableSteps(ids: string[]): Promise<{ total: number; steps: RegenerableStep[] }> {
  const tasks = await db.articleTask.findMany({ where: { id: { in: ids } }, select: { moduleKey: true, legacy: true, stages: { select: { key: true, status: true } } } });
  const steps = new Map<string, RegenerableStep>();
  for (const t of tasks) {
    const manifest = t.legacy ? undefined : getManifest(t.moduleKey);
    if (!manifest) continue;
    const status = new Map(t.stages.map((s) => [s.key, s.status]));
    for (const s of manifest.stages.filter((x) => x.regenerable)) {
      let step = steps.get(s.key);
      if (!step) {
        const label = (key: string) => manifest.stages.find((x) => x.key === key)?.label ?? key;
        step = { key: s.key, label: s.label, description: s.description, has: 0, ready: 0, failed: 0, plan: regenerationPlan(manifest, s.key).map(label) };
        steps.set(s.key, step);
      }
      step.has++;
      if (RAN.includes(status.get(s.key) ?? '')) step.ready++;
      if (status.get(s.key) === 'FAILED') step.failed++;
    }
  }
  return { total: ids.length, steps: [...steps.values()] };
}

/**
 * Regenerate one step of an article from the queue: the same as the article page (regenerateStage), only for a step
 * the article's writer has and that has already run. Anything else is skipped with a reason the queue shows.
 */
export async function regenerateFromQueue(taskId: string, stageKey: string) {
  const task = await loadTask(taskId);
  const stage = getManifest(task.moduleKey)!.stages.find((s) => s.key === stageKey);
  if (!stage) throw new AppError(409, 'NO_SUCH_STEP', `the ${moduleDisplayName(task.moduleKey)} has no such step`);
  if (!stage.regenerable) throw new AppError(409, 'NOT_REGENERABLE', `${stage.label} cannot be regenerated directly`);
  const row = await db.articleStage.findUnique({ where: { taskId_key: { taskId, key: stageKey } }, select: { status: true } });
  if (!row || !RAN.includes(row.status)) throw new AppError(409, 'NOT_REACHED', `${stage.label} has not run yet (Retry continues the article)`);
  return regenerateStage(taskId, stageKey);
}

export const contentSchema = z.object({ html: z.string().max(2_000_000), baseVersion: z.number().int().min(0) });

/** Save owner edits (optimistic concurrency on task.version). The generated original stays untouched. */
export async function saveEditedContent(taskId: string, raw: unknown) {
  const { html, baseVersion } = contentSchema.parse(raw);
  const task = await loadTask(taskId);
  if (task.version !== baseVersion) throw new AppError(409, 'CONFLICT', 'This article changed since you opened it (the worker or another tab updated it). Copy your edits, reload, and apply them again.');
  const clean = sanitizeArticleHtml(html);
  if (task.editedHtml) {
    const asm = await db.articleStage.findUnique({ where: { taskId_key: { taskId, key: 'ASSEMBLY' } } });
    if (asm) await db.articleStageRevision.create({ data: { stageId: asm.id, taskId, key: 'EDITOR', reason: 'previous owner edit', outputHtml: task.editedHtml } });
  }
  const updated = await db.articleTask.update({ where: { id: taskId }, data: { editedHtml: clean, editedAt: new Date(), version: { increment: 1 } } });
  await audit('task.edit-content', 'ArticleTask', taskId, { length: clean.length });
  return { ok: true, version: updated.version, html: clean };
}

export async function discardEdits(taskId: string) {
  const task = await loadTask(taskId);
  if (task.editedHtml) {
    const asm = await db.articleStage.findUnique({ where: { taskId_key: { taskId, key: 'ASSEMBLY' } } });
    if (asm) await db.articleStageRevision.create({ data: { stageId: asm.id, taskId, key: 'EDITOR', reason: 'discarded owner edit', outputHtml: task.editedHtml } });
  }
  const updated = await db.articleTask.update({ where: { id: taskId }, data: { editedHtml: null, editedAt: null, version: { increment: 1 } } });
  return { ok: true, version: updated.version };
}

async function taskConfig(task: { options: string; configSnapshot: string; websiteId: string }): Promise<EffectiveTaskConfig> {
  const snap = parseJson<Partial<EffectiveTaskConfig>>(task.configSnapshot, {});
  const site = await db.website.findUniqueOrThrow({ where: { id: task.websiteId } });
  const options = taskOptionsSchema.safeParse(parseJson(task.options, {}));
  return { ...effectiveTaskConfig(await getSettings(), parseSiteOverrides(site.settingsOverrides), options.success ? options.data : taskOptionsSchema.parse({})), ...snap };
}

/** Re-run the transparent SEO checks on the current (possibly edited) article. */
export async function rerunSeo(taskId: string) {
  const task = await loadTask(taskId);
  const html = task.editedHtml ?? task.assembledHtml;
  if (!html) throw new AppError(409, 'NOT_READY', 'There is no assembled article yet.');
  const config = await taskConfig(task);
  const report = runSeoChecks({
    html,
    moduleKey: task.moduleKey,
    language: task.language,
    keyword: task.focusKeyword ?? task.keyword,
    title: task.selectedTitle,
    seoTitle: task.seoTitle,
    metaDescription: task.metaDescription,
    slug: task.slug,
    categoryName: task.categoryName,
    tags: stringArray(task.tags),
    expectedFaqCount: expectedFaqCount(task.moduleKey, config),
    quickBioRows: config.quickBioRows,
    maxWords: config.maxWords,
    wordRange: wordRangeFor(task.moduleKey, config),
    minKeywordOccurrences: config.minKeywordOccurrences,
    maxKeywordOccurrences: config.maxKeywordOccurrences,
    densityCeilingPct: config.keywordDensityCeilingPct,
    externalLinksEnabled: config.externalLinks,
    internalLinksEnabled: config.internalLinks,
    imagesExpected: config.images && config.imagesRequired,
    brief: parseSeoBrief(task.seoBrief),
  });
  await db.sEOReport.create({ data: { taskId, source: 'INTERNAL', score: report.score, checks: JSON.stringify(report.checks), metrics: JSON.stringify(report.metrics) } });
  await db.articleTask.update({ where: { id: taskId }, data: { seoScore: report.score } });
  return { score: report.score };
}

export const metadataSchema = z.object({
  seoTitle: z.string().trim().max(120).optional(),
  metaDescription: z.string().trim().max(300).optional(),
  slug: z.string().trim().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens').optional(),
  focusKeyword: z.string().trim().max(160).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(15).optional(),
  baseVersion: z.number().int().min(0),
});

export async function saveMetadata(taskId: string, raw: unknown) {
  const input = metadataSchema.parse(raw);
  const task = await loadTask(taskId);
  if (task.version !== input.baseVersion) throw new AppError(409, 'CONFLICT', 'This article changed since you opened it. Reload and try again.');
  const updated = await db.articleTask.update({
    where: { id: taskId },
    data: {
      ...(input.seoTitle !== undefined ? { seoTitle: input.seoTitle } : {}),
      ...(input.metaDescription !== undefined ? { metaDescription: input.metaDescription } : {}),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.focusKeyword !== undefined ? { focusKeyword: input.focusKeyword } : {}),
      ...(input.tags !== undefined ? { tags: JSON.stringify(input.tags) } : {}),
      version: { increment: 1 },
    },
  });
  await audit('task.edit-metadata', 'ArticleTask', taskId, { fields: Object.keys(input).filter((k) => k !== 'baseVersion') });
  return { ok: true, version: updated.version };
}

export const wordpressActionSchema = z
  .object({
    /** resave: save/verify again (same post); overwrite-remote: replace edits made in WordPress; keep-remote: take
     *  the WordPress version as the article's (the edits stay) and finish the WordPress steps;
     *  recreate: create a new draft when the old one is gone or the earlier attempt is ambiguous;
     *  adopt: use an existing post found during reconciliation. */
    mode: z.enum(['resave', 'overwrite-remote', 'keep-remote', 'recreate', 'adopt']).default('resave'),
    adoptPostId: z.number().int().positive().optional(),
  })
  .refine((v) => v.mode !== 'adopt' || v.adoptPostId, { message: 'Choose the post to use.', path: ['adoptPostId'] });

const WP_REASON = /^(Rank Math|WordPress draft|WordPress user|WordPress rejected|Draft #|Final check|The draft could not|Post #|An earlier save may have created)/;

/** WordPress-step settings as they are NOW (the owner may have changed them before re-saving). */
async function currentWordPressConfig(task: { websiteId: string; options: string }): Promise<Partial<EffectiveTaskConfig>> {
  const site = await db.website.findUniqueOrThrow({ where: { id: task.websiteId } });
  const options = taskOptionsSchema.safeParse(parseJson(task.options, {}));
  const config = effectiveTaskConfig(await getSettings(), parseSiteOverrides(site.settingsOverrides), options.success ? options.data : taskOptionsSchema.parse({}));
  return {
    rankMathMode: config.rankMathMode,
    rankMathTargetScore: config.rankMathTargetScore,
    maxRankMathAttempts: config.maxRankMathAttempts,
    rankMathContentCorrection: config.rankMathContentCorrection,
    createMissingTags: config.createMissingTags,
  };
}

/** Run the WordPress steps again for the SAME draft (never a second post unless the owner chooses “recreate”). */
export async function resaveToWordPress(taskId: string, raw: unknown) {
  const task = await loadTask(taskId);
  await assertIdle(taskId);
  const input = wordpressActionSchema.parse(raw ?? {});
  if (!task.assembledHtml && !task.editedHtml) throw new AppError(409, 'NOT_READY', 'The article is not assembled yet.');
  const options = parseJson<Record<string, unknown>>(task.options, {});
  delete options.wpOverwriteRemoteEdits;
  delete options.wpRecreate;
  delete options.wpAdoptPostId;
  options.saveToWordPress = true;
  if (input.mode === 'overwrite-remote') options.wpOverwriteRemoteEdits = true;
  // Keep the WordPress version: it becomes the article's text in the app (the app's version stays as a revision), so
  // the draft step finds nothing to overwrite and finishes with the owner's WordPress edits in place.
  let keep: { editedHtml: string; editedAt: Date; wpContentHash: string } | null = null;
  if (input.mode === 'keep-remote') {
    const wpStage = await db.articleStage.findFirst({ where: { taskId, key: 'WORDPRESS_DRAFT' } });
    const remote = parseJson<{ remoteEdit?: { content?: string; postId?: number } | null }>(wpStage?.privateState ?? '{}', {}).remoteEdit;
    if (!remote?.content) throw new AppError(409, 'NO_WORDPRESS_VERSION', 'The WordPress version was not captured for this article. Press “Save again” on the WordPress tab first: it reads the draft again (nothing is overwritten).');
    const current = task.editedHtml ?? task.assembledHtml ?? '';
    const asm = await db.articleStage.findFirst({ where: { taskId, key: 'ASSEMBLY' } });
    if (asm && current) await db.articleStageRevision.create({ data: { stageId: asm.id, taskId, key: 'EDITOR', reason: 'app version before keeping the WordPress version', outputHtml: current } });
    keep = { editedHtml: sanitizeArticleHtml(remote.content), editedAt: new Date(), wpContentHash: wpContentHash(remote.content) };
  }
  if (input.mode === 'recreate') options.wpRecreate = true;
  if (input.mode === 'adopt') options.wpAdoptPostId = input.adoptPostId;
  const plan = ['WORDPRESS_DRAFT', 'RANKMATH', 'VERIFIED_COMPLETE'];
  const stageErrors = new Set((await db.articleStage.findMany({ where: { taskId, key: { in: plan } }, select: { error: true } })).map((s) => s.error).filter(Boolean));
  await db.articleStage.updateMany({
    where: { taskId, key: { in: plan } },
    data: { status: 'PENDING', error: null, message: `WordPress step requested (${input.mode})`, startedAt: null, completedAt: null, durationMs: null, outputJson: null, privateState: '{}' },
  });
  // Drop reasons produced by the WordPress steps themselves; they are re-evaluated by the new run.
  const reasons = parseJson<string[]>(task.reviewReasons, []).filter((r) => !WP_REASON.test(r) && !stageErrors.has(r));
  await db.articleTask.update({
    where: { id: taskId },
    data: {
      options: JSON.stringify(options),
      status: 'QUEUED',
      message: input.mode === 'resave' ? 'Saving to WordPress again.' : input.mode === 'keep-remote' ? 'WordPress: the version edited in WordPress is kept (chosen by the owner).' : `WordPress: ${input.mode.replace('-', ' ')} requested by the owner.`,
      ...(keep ?? {}),
      nextAction: null,
      reviewReasons: JSON.stringify(reasons),
      verifiedCompleteAt: null,
      wpVerifiedAt: null,
      ...(input.mode === 'recreate' || input.mode === 'adopt' ? { wpCreateMarker: null } : {}),
      configSnapshot: JSON.stringify({ ...parseJson<Record<string, unknown>>(task.configSnapshot, {}), ...(await currentWordPressConfig(task)), saveToWordPress: true }),
      version: { increment: 1 },
    },
  });
  await db.recoveryIncident.updateMany({ where: { taskId, status: 'OPEN', kind: 'UNCERTAIN_WP_CREATE' }, data: { status: 'RESOLVED', resolvedAt: new Date(), resolution: `owner chose ${input.mode}${input.adoptPostId ? ` #${input.adoptPostId}` : ''}` } });
  await audit('task.wordpress', 'ArticleTask', taskId, { mode: input.mode, adoptPostId: input.adoptPostId ?? null, wpPostId: task.wpPostId });
  await ensureArticleRun(taskId, `wordpress:${input.mode}`);
  return { ok: true, mode: input.mode };
}

export const internalLinkSchema = z
  .object({
    /** `line`: the end line (previous article); `related`: the related article in the middle (owner request 2026-11-15). */
    slot: z.enum(['line', 'related']).default('line'),
    mode: z.enum(['auto', 'none', 'url']),
    url: z.string().trim().url('Enter a full URL').max(2000).optional(),
    title: z.string().trim().max(300).optional(),
    /** The related link only: the word or words of the article to put it on (empty: the app chooses). */
    anchor: z.string().trim().max(120).optional(),
  })
  .refine((v) => v.mode !== 'url' || v.url, { message: 'Choose the post to link to.', path: ['url'] });

/** Owner choice for an internal link (the end line or the related link): automatic, none, or a post of this website. */
export async function setInternalLink(taskId: string, raw: unknown) {
  const task = await loadTask(taskId);
  await assertIdle(taskId);
  const input = internalLinkSchema.parse(raw);
  const options = parseJson<Record<string, unknown>>(task.options, {});
  const key = input.slot === 'related' ? 'relatedLinkOverride' : 'internalLinkOverride';
  if (input.mode === 'auto') delete options[key];
  else options[key] = input.mode === 'none' ? { mode: 'none' } : { mode: 'url', url: input.url, title: input.title, ...(input.slot === 'related' && input.anchor ? { anchor: input.anchor } : {}) };
  await db.articleTask.update({ where: { id: taskId }, data: { options: JSON.stringify(options) } });
  await audit('task.internal-link', 'ArticleTask', taskId, { slot: input.slot, mode: input.mode, url: input.url ?? null, anchor: input.anchor ?? null });
  return regenerateStage(taskId, 'INTERNAL_LINKS');
}
