import { Prisma } from '@prisma/client';
import { db } from '../db';
import { getExtensionHealth, getWorkerHealth } from '../health';
import { readKey } from '../gsc/client';
import { allowedSlots, getRateState } from '../chatgpt/rate';
import { languageName } from '../chatgpt/language';
import { isRunnableModuleKey, moduleShortName, statusGroup } from '../domain';
import { parseJson } from '../json';
import { filterSql, statusCountsSql, taskListQuerySchema, type TaskListQuery } from './query';
import { stageEstimates } from './timeline';
import { buckets, photoSummary, type Buckets } from './board-view';

/**
 * The New UI Article Queue (owner request 2026-12-29, with a macOS-style mockup): the four cards above the list, the
 * side menu's live status, and the article panel on the right. Every number is read from this app's own records.
 */

async function statusBuckets(): Promise<Buckets> {
  const rows = await db.$queryRaw<{ status: string; n: bigint | number }[]>(statusCountsSql(taskListQuerySchema.parse({})));
  return buckets(Object.fromEntries(rows.map((r) => [r.status, Number(r.n)])));
}

export interface BoardSummary {
  /**
   * Every website, whatever the board's filters (the side menu's number). The cards count with the list's own filters
   * (`listTasks` with `view: 'board'`); this says how many are outside them (“4 need you on other websites”).
   */
  counts: Buckets;
  /** ChatGPT answers being written right now (one per busy ChatGPT tab). */
  chatgptBusy: number;
  /**
   * WordPress drafts made since `since` (the start of the owner's day), and their usual time from start to draft; with
   * the board's filters (website, writer, search).
   */
  draftsToday: { count: number; avgMs: number | null };
  /** Workflow posts Google confirmed as indexed in the last 7 days, and the requests still waiting for Google (of the chosen website). */
  indexing: { indexedWeek: number; waiting: number; searchConsole: boolean };
  worker: 'online' | 'stale' | 'offline';
  /** Articles that may run at once now, and ChatGPT's slow-down after “too many requests” (until when, why). */
  slots: number;
  backoff: { until: string; reason: string | null } | null;
}

/** The board's filters that the summary follows (the tab does not matter: each card is a tab of its own). */
export type BoardFilter = Pick<TaskListQuery, 'websiteId' | 'moduleKey' | 'q'>;

export async function boardSummary(since: Date, now = new Date(), filter: BoardFilter = {}): Promise<BoardSummary> {
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const drafts = taskListQuerySchema.parse({ websiteId: filter.websiteId, moduleKey: filter.moduleKey, q: filter.q, group: 'draft' });
  const ofSite = filter.websiteId ? { workflow: { websiteId: filter.websiteId } } : {};
  const [counts, chatgptBusy, candidates, indexedWeek, waiting, worker, slots, rate] = await Promise.all([
    statusBuckets(),
    db.queueJob.count({ where: { queue: 'chatgpt', status: 'ACTIVE' } }),
    // A draft made today was last updated today: the list index finds those few rows without reading any article.
    db.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT "id" FROM "ArticleTask" INDEXED BY "ArticleTask_list_idx" ${filterSql(drafts, true, [Prisma.sql`"updatedAt" >= ${since.getTime()}`])}`),
    db.workflowKeyword.count({ where: { status: 'INDEXED', updatedAt: { gte: weekAgo }, ...ofSite } }),
    db.workflowKeyword.count({ where: { status: 'INDEXING_REQUESTED', ...ofSite } }),
    getWorkerHealth(now),
    allowedSlots(db, now),
    getRateState(),
  ]);
  const made = candidates.length
    ? (await db.articleTask.findMany({ where: { id: { in: candidates.map((c) => c.id) } }, select: { startedAt: true, wpDraftAt: true } })).filter((t) => t.wpDraftAt && t.wpDraftAt >= since)
    : [];
  const times = made.flatMap((t) => (t.startedAt && t.wpDraftAt && t.wpDraftAt > t.startedAt ? [t.wpDraftAt.getTime() - t.startedAt.getTime()] : []));
  return {
    counts,
    chatgptBusy,
    draftsToday: { count: made.length, avgMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null },
    indexing: { indexedWeek, waiting, searchConsole: readKey() !== null },
    worker: worker.state,
    slots,
    backoff: rate.backoffUntil && new Date(rate.backoffUntil) > now ? { until: rate.backoffUntil, reason: rate.reason } : null,
  };
}

export interface ShellStatus {
  worker: 'online' | 'stale' | 'offline';
  chatgpt: { state: 'connected' | 'stale' | 'never'; tabs: number };
  searchConsole: boolean;
  queue: { unfinished: number; needs: number };
  /** Each website with its number of articles in this app (most first). */
  websites: { id: string; name: string; count: number }[];
}

/** The side menu's live status (New UI): ChatGPT, Search Console, the worker, and the article counts. */
export async function shellStatus(now = new Date()): Promise<ShellStatus> {
  const [worker, extension, counts, sites, perSite] = await Promise.all([
    getWorkerHealth(now),
    getExtensionHealth(now),
    statusBuckets(),
    db.website.findMany({ select: { id: true, name: true } }),
    db.articleTask.groupBy({ by: ['websiteId'], _count: { _all: true } }),
  ]);
  const count = new Map(perSite.map((r) => [r.websiteId, r._count._all]));
  return {
    worker: worker.state,
    chatgpt: { state: extension.state, tabs: extension.tabs },
    searchConsole: readKey() !== null,
    queue: { unfinished: counts.unfinished, needs: counts.needs },
    websites: sites
      .map((s) => ({ id: s.id, name: s.name, count: count.get(s.id) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

export interface TaskGlance {
  id: string;
  keyword: string;
  title: string | null;
  websiteId: string;
  websiteName: string;
  writer: string;
  language: string;
  country: string;
  status: string;
  group: string;
  message: string | null;
  nextAction: string | null;
  legacy: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  wpEditUrl: string | null;
  wpPostId: number | null;
  words: number | null;
  seoScore: number | null;
  rankMathScore: number | null;
  photos: { count: number; origin: string | null; showId: string | null };
  stages: { key: string; label: string; status: string; startedAt: string | null; completedAt: string | null; durationMs: number | null; message: string | null; error: string | null }[];
  /** The usual time of each step on this computer (median of its own finished runs; none below 3 runs). */
  estimates: Record<string, number>;
  now: string;
}

/** One article for the panel on the right: small, so it can be asked for every few seconds while the article runs. */
export async function taskGlance(id: string, now = new Date()): Promise<TaskGlance | null> {
  const t = await db.articleTask.findUnique({
    where: { id },
    select: {
      id: true,
      keyword: true,
      selectedTitle: true,
      moduleKey: true,
      websiteId: true,
      website: { select: { name: true } },
      language: true,
      targetCountry: true,
      status: true,
      message: true,
      nextAction: true,
      legacy: true,
      createdAt: true,
      startedAt: true,
      completedAt: true,
      wpDraftAt: true,
      wpEditUrl: true,
      wpPostId: true,
      seoScore: true,
      rankMathScore: true,
      metrics: true,
      stages: { orderBy: { position: 'asc' }, select: { key: true, label: true, status: true, startedAt: true, completedAt: true, durationMs: true, message: true, error: true } },
      mediaAssets: { orderBy: { createdAt: 'asc' }, select: { id: true, role: true, origin: true, status: true } },
    },
  });
  if (!t) return null;
  const estimates = await stageEstimates(
    t.stages.filter((s) => s.status === 'PENDING' || s.status === 'RUNNING' || s.status === 'WAITING').map((s) => s.key),
    t.id,
  );
  const words = Number((parseJson<{ seo?: { words?: unknown } }>(t.metrics, {}).seo ?? {}).words);
  const finished = t.wpDraftAt ?? t.completedAt;
  return {
    id: t.id,
    keyword: t.keyword,
    title: t.selectedTitle,
    websiteId: t.websiteId,
    websiteName: t.website.name,
    writer: moduleShortName(t.moduleKey),
    language: languageName(t.language),
    country: t.targetCountry,
    status: t.status,
    group: statusGroup(t.status),
    message: t.message,
    nextAction: t.nextAction,
    legacy: t.legacy || !isRunnableModuleKey(t.moduleKey),
    createdAt: t.createdAt.toISOString(),
    startedAt: t.startedAt?.toISOString() ?? null,
    finishedAt: finished && (t.status === 'DRAFT_CREATED' || t.status === 'COMPLETED') ? finished.toISOString() : null,
    wpEditUrl: t.wpEditUrl,
    wpPostId: t.wpPostId,
    words: Number.isFinite(words) && words > 0 ? words : null,
    seoScore: t.seoScore,
    rankMathScore: t.rankMathScore,
    photos: photoSummary(t.mediaAssets),
    stages: t.stages.map((s) => ({
      key: s.key,
      label: s.label,
      status: s.status,
      startedAt: s.startedAt?.toISOString() ?? null,
      completedAt: s.completedAt?.toISOString() ?? null,
      durationMs: s.durationMs,
      message: s.message ? s.message.slice(0, 200) : null,
      error: s.error ? s.error.slice(0, 300) : null,
    })),
    estimates,
    now: now.toISOString(),
  };
}
