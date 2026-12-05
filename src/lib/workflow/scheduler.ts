import type { Website, Workflow, WorkflowKeyword } from '@prisma/client';
import { db } from '../db';
import { log } from '../log';
import { isActiveModuleKey, moduleDisplayName, writerTypeToModule, type ActiveModuleKey } from '../domain';
import { findRuleCategory, missingRuleCategoryMessage } from '../celebrity-category';
import { categoryRuleFor } from '../writers/rules';
import { ensureCustomWriters } from '../writers/store';
import { parseJson } from '../json';
import { enqueue } from '../queue';
import { createArticleTask } from '../tasks/create';
import { retryTask } from '../tasks/lifecycle';
import { upcomingSlots } from './time';

/**
 * The publishing scheduler (spec §14). One tick ≈ once a minute. It works on
 * the database only and ENQUEUES jobs — it never opens a browser:
 *  1. syncs keywords with their article tasks (verified draft → READY);
 *  2. moves keywords whose slot passed before they were ready to the next
 *     free slot (bounded by maxRetries, then FAILED with the reason);
 *  3. READY keywords on sites with publishing allowed → one wp.schedule job;
 *     scheduled ones past their time → one wp.verify-published job at a time
 *     (every 5 min for 2 h, then every 30; a missed schedule is published);
 *  4. starts new articles: next WAITING keyword (by position), next free
 *     slot (unique per website and time), within the write-ahead horizon and
 *     the backlog cap. A keyword the owner moved to a later day keeps its
 *     planned (reserved) slot and starts within the write-ahead time before it.
 */

export const SCHEDULE_LEAD_MS = 5 * 60_000;
/**
 * Owner report (morgan carey, slot 7:00 pm, still “scheduled” at 7:15): WordPress publishes a scheduled post with its
 * own scheduler (WP-Cron), which on many hosts runs late or never (“Missed schedule”). This long after its time, the
 * check starts WP-Cron and, if WordPress still has not published it, publishes it itself (src/wordpress/schedule.ts).
 */
export const MISSED_SCHEDULE_GRACE_MS = 2 * 60_000;
/** A scheduling try that failed is made again after this long. */
const RETRY_SCHEDULE_MS = 10 * 60_000;
/** After the slot the publication is checked every 5 minutes for 2 hours (a failed check is soon tried again), then every 30. */
const verifyWindowMs = (slot: Date, now: Date) => (now.getTime() - slot.getTime() < 2 * 3_600_000 ? 5 * 60_000 : 30 * 60_000);
const SLOT_HORIZON_DAYS = 60;

export type WorkflowWithSite = Workflow & { website: Website };

/** A keyword's writer the owner gave it: chosen (Add keywords, Change writer, an import's writer column), or by the
 * website's routing rules or the writer's own “Keywords for this writer”. */
const OWNER_SOURCES = new Set(['OVERRIDE', 'SITE_RULE', 'WRITER_RULE']);

export interface WriterChoiceResult {
  writer: ActiveModuleKey | null;
  /** 'keyword': the keyword's own writer; 'workflow': the workflow's writer (Workflow settings → Writer). */
  from: 'keyword' | 'workflow' | null;
}

/**
 * The writer a keyword is written with. Owner report (2026-12-05: “my own writers are sometimes not used, the built-in
 * ones are”): the workflow's writer (“… for every keyword”) replaced every keyword's writer, also one the owner had
 * chosen for that keyword, while the queue kept showing the chosen one. Now a writer the owner gave the keyword wins;
 * the workflow's writer takes the keywords whose writer was only detected, or not chosen yet.
 */
export function writerChoice(wf: Pick<Workflow, 'writerPreference'>, kw: Pick<WorkflowKeyword, 'writerType' | 'detectionSource'>): WriterChoiceResult {
  const own = writerTypeToModule(kw.writerType);
  if (own && OWNER_SOURCES.has(kw.detectionSource ?? '')) return { writer: own, from: 'keyword' };
  if (isActiveModuleKey(wf.writerPreference)) return { writer: wf.writerPreference, from: 'workflow' };
  return { writer: own, from: own ? 'keyword' : null };
}

export function writerFor(wf: Pick<Workflow, 'writerPreference'>, kw: Pick<WorkflowKeyword, 'writerType' | 'detectionSource'>): ActiveModuleKey | null {
  return writerChoice(wf, kw).writer;
}

export const slotRules = (wf: Pick<Workflow, 'slots' | 'weekdays' | 'slotTimezone'>) => ({ slots: parseJson<string[]>(wf.slots, []), weekdays: parseJson<number[]>(wf.weekdays, []), timezone: wf.slotTimezone });

/** The next slot of this workflow that no article of the same website occupies (earliest ≥ `after`). */
export async function nextFreeSlot(wf: WorkflowWithSite, after: Date): Promise<Date | null> {
  const slots = upcomingSlots(slotRules(wf), after, SLOT_HORIZON_DAYS);
  if (!slots.length) return null;
  const taken = new Set((await db.slotReservation.findMany({ where: { websiteId: wf.websiteId, scheduledAt: { gte: slots[0], lte: slots[slots.length - 1] } }, select: { scheduledAt: true } })).map((r) => r.scheduledAt.getTime()));
  return slots.find((s) => !taken.has(s.getTime())) ?? null;
}

/** Reserve a slot for a keyword (moving an existing reservation). Unique per website+time, so two keywords can never share one. */
export async function reserveSlot(wf: WorkflowWithSite, keywordId: string, after: Date): Promise<Date | null> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const slot = await nextFreeSlot(wf, after);
    if (!slot) return null;
    try {
      await db.slotReservation.upsert({ where: { workflowKeywordId: keywordId }, create: { websiteId: wf.websiteId, scheduledAt: slot, workflowKeywordId: keywordId }, update: { scheduledAt: slot, websiteId: wf.websiteId } });
      return slot;
    } catch {
      after = new Date(slot.getTime() + 1000); // taken concurrently: try the next one
    }
  }
  return null;
}

async function release(keywordId: string) {
  await db.slotReservation.deleteMany({ where: { workflowKeywordId: keywordId } });
}

/** Move a keyword to the next free slot, counting it against maxRetries. */
export async function moveToNextSlot(wf: WorkflowWithSite, kw: WorkflowKeyword, now: Date, reason: string): Promise<'moved' | 'failed'> {
  const retries = kw.retries + 1;
  if (retries > wf.maxRetries) {
    await release(kw.id);
    await db.workflowKeyword.update({ where: { id: kw.id }, data: { status: 'FAILED', retries, lastError: `${reason} Stopped after ${wf.maxRetries} automatic moves — check the article, then retry it here.` } });
    await log({ level: 'warn', category: 'workflow', taskId: kw.taskId, message: `Workflow keyword “${kw.keyword}” failed: ${reason}` });
    return 'failed';
  }
  const slot = await reserveSlot(wf, kw.id, new Date(now.getTime() + SCHEDULE_LEAD_MS));
  await db.workflowKeyword.update({ where: { id: kw.id }, data: { scheduledAt: slot, retries, lastError: `${reason} Moved to the next free slot.` } });
  return 'moved';
}

export interface TickReport {
  workflows: number;
  started: number;
  ready: number;
  /** Verified drafts on draft-only websites whose slot passed (they stay drafts for the owner). */
  kept: number;
  moved: number;
  failed: number;
  scheduleJobs: number;
  verifyJobs: number;
}

export async function schedulerTick(now = new Date()): Promise<TickReport> {
  const report: TickReport = { workflows: 0, started: 0, ready: 0, kept: 0, moved: 0, failed: 0, scheduleJobs: 0, verifyJobs: 0 };
  await ensureCustomWriters();
  const workflows = await db.workflow.findMany({ where: { active: true }, include: { website: true } });
  for (const wf of workflows) {
    report.workflows++;
    await tickWorkflow(wf, now, report);
  }
  return report;
}

async function tickWorkflow(wf: WorkflowWithSite, now: Date, report: TickReport) {
  const publishing = wf.website.canPublish && Boolean(wf.website.canPublishAcknowledgedAt);
  // 1. Sync WRITING keywords with their tasks.
  const writing = await db.workflowKeyword.findMany({ where: { workflowId: wf.id, status: 'WRITING' } });
  const tasks = writing.length ? await db.articleTask.findMany({ where: { id: { in: writing.map((k) => k.taskId).filter((x): x is string => Boolean(x)) } } }) : [];
  for (const kw of writing) {
    const task = tasks.find((t) => t.id === kw.taskId);
    if (!task) continue;
    const blocked = parseJson<{ publishBlocked?: string[] }>(task.options, {}).publishBlocked;
    if (task.status === 'COMPLETED' && task.wpPostId && publishing && blocked?.length) {
      // Saved without holding for review, but with a serious problem: never published automatically.
      await release(kw.id);
      await db.workflowKeyword.update({ where: { id: kw.id }, data: { status: 'FAILED', lastError: `Draft #${task.wpPostId} saved but not published: ${blocked.join(' ').slice(0, 300)} Publish it yourself in WordPress, or select it and use Force continue to publish it at the next free slot anyway.` } });
      report.failed++;
    } else if (task.status === 'COMPLETED' && task.wpPostId) {
      await db.workflowKeyword.update({ where: { id: kw.id }, data: { status: 'READY', lastError: publishing ? null : 'Draft verified. Publishing is off for this website, so it stays a draft.' } });
      kw.status = 'READY';
      report.ready++;
    } else if (task.status === 'FAILED') {
      if (kw.retries < wf.maxRetries) {
        await retryTask(task.id).catch(() => undefined);
        await db.workflowKeyword.update({ where: { id: kw.id }, data: { retries: kw.retries + 1, lastError: `Article failed (${(task.message ?? '').slice(0, 200)}); retrying.` } });
      } else {
        await release(kw.id);
        await db.workflowKeyword.update({ where: { id: kw.id }, data: { status: 'FAILED', lastError: `Article failed after ${wf.maxRetries} retries: ${(task.message ?? '').slice(0, 300)}` } });
        report.failed++;
      }
    } else if (task.status === 'CANCELLED') {
      await release(kw.id);
      await db.workflowKeyword.update({ where: { id: kw.id }, data: { status: 'SKIPPED', lastError: 'The article was cancelled.' } });
    } else if (['NEEDS_REVIEW', 'AWAITING_TITLE_APPROVAL', 'AWAITING_ARTICLE_APPROVAL', 'LOGIN_REQUIRED', 'PAUSED'].includes(task.status)) {
      const msg = `Waiting for you: ${task.nextAction ?? task.message ?? task.status}`.slice(0, 400);
      if (kw.lastError !== msg) await db.workflowKeyword.update({ where: { id: kw.id }, data: { lastError: msg } });
    }
  }

  // 2. Slots that passed before the article was ready (or, on publishing sites, before it was scheduled) move on.
  const late = await db.workflowKeyword.findMany({ where: { workflowId: wf.id, status: { in: publishing ? ['WRITING', 'READY'] : ['WRITING'] }, scheduledAt: { lte: new Date(now.getTime() + (publishing ? SCHEDULE_LEAD_MS / 2 : 0)) } } });
  for (const kw of late) {
    const outcome = await moveToNextSlot(wf, kw, now, kw.status === 'WRITING' ? 'The article was not ready by its slot.' : 'The draft could not be scheduled before its slot.');
    if (outcome === 'moved') report.moved++;
    else report.failed++;
  }

  // 2b. Draft-only websites: once its slot has passed, a verified draft is finished here and leaves the backlog.
  // It stays a draft in WordPress for the owner to publish; nothing is published.
  if (!publishing) {
    const kept = await db.workflowKeyword.updateMany({ where: { workflowId: wf.id, status: 'READY', scheduledAt: { lte: now } }, data: { status: 'DONE', lastError: 'Its slot has passed. Publishing is off for this website, so the verified draft stays in WordPress for you to publish.' } });
    report.kept += kept.count;
  }

  // 3. Jobs for the WordPress side (control queue; idempotent per slot).
  for (const kw of await db.workflowKeyword.findMany({ where: { workflowId: wf.id, status: { in: ['WRITING', 'READY'] }, scheduledAt: null } })) {
    const at = await reserveSlot(wf, kw.id, new Date(now.getTime() + SCHEDULE_LEAD_MS));
    await db.workflowKeyword.update({ where: { id: kw.id }, data: { scheduledAt: at, lastError: at ? kw.lastError : 'No free slot found; add slots to the workflow.' } });
  }
  if (publishing) {
    const ready = await db.workflowKeyword.findMany({ where: { workflowId: wf.id, status: 'READY', scheduledAt: { gt: new Date(now.getTime() + SCHEDULE_LEAD_MS / 2) } } });
    for (const kw of ready) {
      const key = `wp-schedule:${kw.id}:${kw.scheduledAt!.toISOString()}:${kw.retries}`;
      // A try that failed (WordPress not reached, a sign-in that ended) is tried again every 10 minutes, not only
      // when the slot comes too close and moves (owner report 2026-11-15: keywords stuck on a WordPress sign-in).
      const last = await db.queueJob.findFirst({ where: { kind: 'wp.schedule', relatedId: kw.id, idempotencyKey: { startsWith: key } }, orderBy: { createdAt: 'desc' }, select: { status: true } });
      const idempotencyKey = last?.status === 'FAILED' ? `${key}:retry:${Math.floor(now.getTime() / RETRY_SCHEDULE_MS)}` : key;
      const { created } = await enqueue({ queue: 'control', kind: 'wp.schedule', idempotencyKey, websiteId: wf.websiteId, relatedId: kw.id, payload: { keywordId: kw.id, websiteId: wf.websiteId } });
      if (created) report.scheduleJobs++;
    }
  }
  const due = await db.workflowKeyword.findMany({ where: { workflowId: wf.id, status: 'SCHEDULED', scheduledAt: { lte: new Date(now.getTime() - MISSED_SCHEDULE_GRACE_MS) } } });
  for (const kw of due) {
    // One check at a time (a waiting one is not joined by another every window).
    if (await db.queueJob.count({ where: { kind: 'wp.verify-published', relatedId: kw.id, status: { in: ['WAITING', 'ACTIVE'] } } })) continue;
    const width = verifyWindowMs(kw.scheduledAt!, now);
    const bucket = `${width / 60_000}m${Math.floor(now.getTime() / width)}`;
    const { created } = await enqueue({ queue: 'control', kind: 'wp.verify-published', idempotencyKey: `wp-verify:${kw.id}:${bucket}`, websiteId: wf.websiteId, relatedId: kw.id, payload: { keywordId: kw.id, websiteId: wf.websiteId } });
    if (created) report.verifyJobs++;
  }

  // 3b. A keyword moved to a later day whose planned slot came before its article could start (the backlog was full):
  // the planned slot is given back, and it takes the next free slot when it starts.
  const passed = await db.workflowKeyword.findMany({ where: { workflowId: wf.id, status: 'WAITING', scheduledAt: { lte: new Date(now.getTime() + SCHEDULE_LEAD_MS) } }, select: { id: true } });
  for (const kw of passed) {
    await release(kw.id);
    await db.workflowKeyword.update({ where: { id: kw.id }, data: { scheduledAt: null } });
  }

  // 4. Start new articles within the backlog cap and the write-ahead horizon.
  // Keywords that need the owner's writer choice are flagged right away, whatever the backlog.
  if (wf.writerPreference === 'AUTO') await db.workflowKeyword.updateMany({ where: { workflowId: wf.id, status: 'WAITING', writerType: 'UNKNOWN', lastError: null }, data: { lastError: 'Choose a writer for this keyword.' } });
  let backlog = await db.workflowKeyword.count({ where: { workflowId: wf.id, status: { in: ['WRITING', 'READY'] } } });
  if (backlog >= wf.maxBacklog) return;
  const waiting = await db.workflowKeyword.findMany({ where: { workflowId: wf.id, status: 'WAITING' }, orderBy: { position: 'asc' }, take: 50 });
  // Once the next free slot is beyond the write-ahead time, only keywords with a planned slot can still start.
  let freeSlotsAhead = true;
  for (const kw of waiting) {
    if (backlog >= wf.maxBacklog) break;
    const { writer, from } = writerChoice(wf, kw);
    if (!writer) {
      const msg = 'Choose a writer for this keyword.';
      if (kw.lastError !== msg) await db.workflowKeyword.update({ where: { id: kw.id }, data: { lastError: msg } });
      continue;
    }
    const rule = categoryRuleFor(writer);
    if (rule.mode !== 'chatgpt' && !findRuleCategory(await db.category.findMany({ where: { websiteId: wf.websiteId } }), rule, wf.website.language)) {
      // Celebrity articles always go into the website's “Celebrity” category (German: “Prominente”); the owner's
      // writers may always use another fixed category.
      const msg = missingRuleCategoryMessage(wf.website.name, rule, wf.website.language, moduleDisplayName(writer));
      if (kw.lastError !== msg) await db.workflowKeyword.update({ where: { id: kw.id }, data: { lastError: msg } });
      continue;
    }
    const planned = kw.scheduledAt ? await db.slotReservation.findFirst({ where: { workflowKeywordId: kw.id, scheduledAt: kw.scheduledAt } }) : null;
    if (!planned && !freeSlotsAhead) continue;
    const slot = planned ? planned.scheduledAt : await nextFreeSlot(wf, new Date(now.getTime() + SCHEDULE_LEAD_MS));
    if (!slot) {
      freeSlotsAhead = false;
      continue;
    }
    if (wf.writeAheadHours > 0 && slot.getTime() - now.getTime() > wf.writeAheadHours * 3_600_000) {
      if (!planned) freeSlotsAhead = false;
      continue;
    }
    const reserved = planned ? planned.scheduledAt : await reserveSlot(wf, kw.id, new Date(now.getTime() + SCHEDULE_LEAD_MS));
    if (!reserved) {
      freeSlotsAhead = false;
      continue;
    }
    try {
      const { task } = await createArticleTask(
        {
          moduleKey: writer,
          keyword: kw.keyword,
          secondaryKeywords: parseJson<string[]>(kw.secondaryKeywords, []),
          exampleTitle: kw.exampleTitle,
          websiteId: wf.websiteId,
          options: { images: wf.imagesOverride === 'on' ? 'on' : wf.imagesOverride === 'off' ? 'off' : 'site', saveToWordPress: true },
          idempotencyKey: `workflow-kw:${kw.id}`,
        },
        { source: 'WORKFLOW', workflowKeywordId: kw.id, routeDecision: { source: from === 'workflow' ? 'WORKFLOW' : (kw.detectionSource ?? 'RULE'), moduleKey: writer, rationale: from === 'workflow' ? 'The workflow\'s writer (Workflow settings → Writer).' : kw.detectionReason, confidence: from === 'workflow' ? 1 : kw.detectionConfidence } },
      );
      await db.workflowKeyword.update({ where: { id: kw.id }, data: { status: 'WRITING', taskId: task.id, scheduledAt: reserved, lastError: null } });
      backlog++;
      report.started++;
    } catch (error) {
      await release(kw.id);
      await db.workflowKeyword.update({ where: { id: kw.id }, data: { scheduledAt: null, lastError: `Could not start the article: ${(error as Error).message}`.slice(0, 400) } });
    }
  }
}
