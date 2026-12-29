import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '../db';
import { DRAFT_STATUSES, PAUSED_STATUSES, REVIEW_STATUSES, RUNNING_STATUSES, isRunnableModuleKey, statusGroup, type StatusGroup } from '../domain';
import { parseJson, stringArray } from '../json';
import { buckets, sourceLine, stepInfo, type Buckets, type StepInfo } from './board-view';

export const taskListQuerySchema = z.object({
  group: z.enum(['all', 'queued', 'running', 'review', 'paused', 'draft', 'failed', 'cancelled', 'active', 'needs']).default('all'),
  websiteId: z.string().max(40).optional(),
  moduleKey: z.string().max(80).optional(),
  q: z.string().max(200).optional(),
  campaignId: z.string().max(40).optional(),
  source: z.string().max(20).optional(),
  sort: z.enum(['updated', 'created', 'keyword', 'status', 'seo']).default('updated'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  from: z.string().optional(),
  to: z.string().optional(),
  /** `board`: the New UI Article Queue also gets each row's step (“Images 9/17”) and source line. */
  view: z.enum(['list', 'board']).default('list'),
});
export type TaskListQuery = z.output<typeof taskListQuerySchema>;

export function groupWhere(group: TaskListQuery['group']): Prisma.ArticleTaskWhereInput {
  switch (group) {
    case 'queued':
      return { status: 'QUEUED' };
    case 'running':
      return { status: { in: RUNNING_STATUSES } };
    case 'review':
      return { status: { in: REVIEW_STATUSES } };
    case 'paused':
      return { status: { in: PAUSED_STATUSES } };
    case 'draft':
      return { status: { in: DRAFT_STATUSES } };
    case 'failed':
      return { status: 'FAILED' };
    case 'cancelled':
      return { status: 'CANCELLED' };
    case 'active':
      return { status: { notIn: ['COMPLETED', 'CANCELLED', 'DRAFT_CREATED'] } };
    // Owner request 2026-12-29 (the New UI Article Queue): everything waiting for the owner in one tab.
    case 'needs':
      return { status: { in: [...REVIEW_STATUSES, ...PAUSED_STATUSES, 'FAILED'] } };
    default:
      return {};
  }
}

export function taskWhere(query: TaskListQuery): Prisma.ArticleTaskWhereInput {
  const from = query.from ? new Date(query.from) : null;
  const to = query.to ? new Date(query.to) : null;
  return {
    ...groupWhere(query.group),
    ...(query.websiteId ? { websiteId: query.websiteId } : {}),
    ...(query.moduleKey ? { moduleKey: query.moduleKey } : {}),
    ...(query.campaignId ? { campaignId: query.campaignId } : {}),
    ...(query.source ? { source: query.source } : {}),
    ...(query.q ? { OR: [{ keyword: { contains: query.q } }, { selectedTitle: { contains: query.q } }, { seoTitle: { contains: query.q } }] } : {}),
    ...(from && !Number.isNaN(from.getTime()) ? { createdAt: { gte: from } } : {}),
    ...(to && !Number.isNaN(to.getTime()) ? { createdAt: { ...(from ? { gte: from } : {}), lte: to } } : {}),
  };
}

export interface TaskListRow {
  id: string;
  keyword: string;
  moduleKey: string;
  websiteId: string;
  websiteName: string;
  language: string;
  status: string;
  group: StatusGroup;
  stage: string | null;
  percent: number;
  message: string | null;
  nextAction: string | null;
  pausedFor: string | null;
  seoScore: number | null;
  rankMathScore: number | null;
  wpEditUrl: string | null;
  wpPostId: number | null;
  categoryName: string | null;
  secondaryKeywords: string[];
  exampleTitle: string | null;
  selectedTitle: string | null;
  legacy: boolean;
  source: string;
  createdAt: string;
  updatedAt: string;
  job: { status: string; owner: string | null; runAt: string; attempts: number; error: string | null; queue: string } | null;
  chatgpt: { status: string; tab: string | null; runAt: string; errorCode: string | null } | null;
  reviewReasons: string[];
  /** With `view: 'board'` only. */
  step?: StepInfo;
  sourceLine?: string;
}

/** The statuses a tab shows: `in` (only these), `notIn` (all but these) or every status. */
function groupStatuses(group: TaskListQuery['group']): { in?: string[]; notIn?: string[] } {
  const where = groupWhere(group).status;
  if (!where) return {};
  if (typeof where === 'string') return { in: [where] };
  const w = where as { in?: string[]; notIn?: string[] };
  return w.in ? { in: w.in } : { notIn: w.notIn };
}

function inGroup(group: TaskListQuery['group'], status: string): boolean {
  const g = groupStatuses(group);
  return g.in ? g.in.includes(status) : g.notIn ? !g.notIn.includes(status) : true;
}

/**
 * The list's filters as SQL over the list index's columns only (the same filters as `taskWhere`), plus any `extra`
 * conditions on those columns (the board's “Drafts today”).
 */
export function filterSql(query: TaskListQuery, withGroup: boolean, extra: Prisma.Sql[] = []): Prisma.Sql {
  const parts: Prisma.Sql[] = [...extra];
  const g = withGroup ? groupStatuses(query.group) : {};
  if (g.in) parts.push(Prisma.sql`"status" IN (${Prisma.join(g.in)})`);
  if (g.notIn) parts.push(Prisma.sql`"status" NOT IN (${Prisma.join(g.notIn)})`);
  if (query.websiteId) parts.push(Prisma.sql`"websiteId" = ${query.websiteId}`);
  if (query.moduleKey) parts.push(Prisma.sql`"moduleKey" = ${query.moduleKey}`);
  if (query.campaignId) parts.push(Prisma.sql`"campaignId" = ${query.campaignId}`);
  if (query.source) parts.push(Prisma.sql`"source" = ${query.source}`);
  if (query.q) {
    // A literal search: % and _ in the text are not wildcards.
    const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    parts.push(Prisma.sql`("keyword" LIKE ${like} ESCAPE '\\' OR "selectedTitle" LIKE ${like} ESCAPE '\\' OR "seoTitle" LIKE ${like} ESCAPE '\\')`);
  }
  const from = query.from ? new Date(query.from) : null;
  const to = query.to ? new Date(query.to) : null;
  if (from && !Number.isNaN(from.getTime())) parts.push(Prisma.sql`"createdAt" >= ${from.getTime()}`);
  if (to && !Number.isNaN(to.getTime())) parts.push(Prisma.sql`"createdAt" <= ${to.getTime()}`);
  return parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, ' AND ')}` : Prisma.empty;
}

const SORT_COLUMN: Record<TaskListQuery['sort'], string> = { updated: '"updatedAt"', created: '"createdAt"', keyword: '"keyword"', status: '"status"', seo: '"seoScore"' };

/** The ids of the list's page, in order (equal values in id order, so pages never overlap). */
export function pageIdsSql(query: TaskListQuery): Prisma.Sql {
  const dir = query.dir === 'asc' ? 'ASC' : 'DESC';
  const order = Prisma.raw(`${SORT_COLUMN[query.sort]} ${dir}, "id" ${dir}`);
  return Prisma.sql`SELECT "id" FROM "ArticleTask" INDEXED BY "ArticleTask_list_idx" ${filterSql(query, true)} ORDER BY ${order} LIMIT ${query.limit} OFFSET ${query.offset}`;
}

/** How many articles of each status match the filters (for the tab counts and the total). */
export function statusCountsSql(query: TaskListQuery): Prisma.Sql {
  return Prisma.sql`SELECT "status", COUNT(*) AS "n" FROM "ArticleTask" INDEXED BY "ArticleTask_list_idx" ${filterSql(query, false)} GROUP BY "status"`;
}

/**
 * Owner report 2026-12-28 (“every filter takes time to update”): the article text sits in the same rows, before
 * columns such as `updatedAt`, so sorting or filtering through the rows read every article in full. The page's ids
 * and the tab counts are found in `ArticleTask_list_idx` alone (it holds every column the list filters and sorts on),
 * then only the rows on the page are read.
 */
export async function listTasks(query: TaskListQuery): Promise<{ rows: TaskListRow[]; total: number; counts: Record<string, number>; buckets?: Buckets }> {
  const [pageIds, grouped] = await Promise.all([db.$queryRaw<{ id: string }[]>(pageIdsSql(query)), db.$queryRaw<{ status: string; n: bigint | number }[]>(statusCountsSql(query))]);
  const found = pageIds.length
    ? await db.articleTask.findMany({
        where: { id: { in: pageIds.map((r) => r.id) } },
        select: {
          id: true,
          keyword: true,
          moduleKey: true,
          websiteId: true,
          language: true,
          status: true,
          stage: true,
          percent: true,
          message: true,
          nextAction: true,
          pausedFor: true,
          seoScore: true,
          rankMathScore: true,
          wpEditUrl: true,
          wpPostId: true,
          categoryName: true,
          secondaryKeywords: true,
          exampleTitle: true,
          selectedTitle: true,
          legacy: true,
          source: true,
          createdAt: true,
          updatedAt: true,
          reviewReasons: true,
          campaignRowId: true,
          website: { select: { name: true } },
        },
      })
    : [];
  // In the page's order (a row deleted between the two reads is left out).
  const byId = new Map(found.map((t) => [t.id, t]));
  const tasks = pageIds.flatMap((r) => byId.get(r.id) ?? []);
  const ids = tasks.map((t) => t.id);
  const jobs = ids.length
    ? await db.queueJob.findMany({
        where: { taskId: { in: ids }, status: { in: ['WAITING', 'ACTIVE'] } },
        select: { taskId: true, queue: true, status: true, lockedBy: true, claimedByTab: true, runAt: true, attempts: true, error: true, errorCode: true },
      })
    : [];
  const board = query.view === 'board' && ids.length > 0;
  const [stages, campaignRows] = board
    ? await Promise.all([
        db.articleStage.findMany({ where: { taskId: { in: ids } }, orderBy: { position: 'asc' }, select: { taskId: true, key: true, label: true, status: true } }),
        db.campaignRow.findMany({ where: { id: { in: tasks.flatMap((t) => (t.campaignRowId ? [t.campaignRowId] : [])) } }, select: { id: true, line: true } }),
      ])
    : [[], []];
  const counts: Record<string, number> = { all: 0, queued: 0, running: 0, review: 0, paused: 0, draft: 0, failed: 0, cancelled: 0, needs: 0 };
  let total = 0;
  for (const g of grouped) {
    const n = Number(g.n);
    counts[statusGroup(g.status)] += n;
    counts.all += n;
    if (inGroup(query.group, g.status)) total += n;
  }
  counts.needs = counts.review + counts.paused + counts.failed;
  const rows: TaskListRow[] = tasks.map((t) => {
    const article = jobs.find((j) => j.taskId === t.id && j.queue === 'article');
    const chat = jobs.find((j) => j.taskId === t.id && j.queue === 'chatgpt');
    return {
      id: t.id,
      keyword: t.keyword,
      moduleKey: t.moduleKey,
      websiteId: t.websiteId,
      websiteName: t.website.name,
      language: t.language,
      status: t.status,
      group: statusGroup(t.status),
      stage: t.stage,
      percent: t.percent,
      message: t.message,
      nextAction: t.nextAction,
      pausedFor: t.pausedFor,
      seoScore: t.seoScore,
      rankMathScore: t.rankMathScore,
      wpEditUrl: t.wpEditUrl,
      wpPostId: t.wpPostId,
      categoryName: t.categoryName,
      secondaryKeywords: stringArray(t.secondaryKeywords),
      exampleTitle: t.exampleTitle,
      selectedTitle: t.selectedTitle,
      // Records of a retired writer are read-only even if they were created after the retirement ran.
      legacy: t.legacy || !isRunnableModuleKey(t.moduleKey),
      source: t.source,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      reviewReasons: parseJson<string[]>(t.reviewReasons, []),
      job: article ? { status: article.status, owner: article.lockedBy, runAt: article.runAt.toISOString(), attempts: article.attempts, error: article.error, queue: article.queue } : null,
      chatgpt: chat ? { status: chat.status, tab: chat.claimedByTab, runAt: chat.runAt.toISOString(), errorCode: chat.errorCode } : null,
      ...(board
        ? {
            step: stepInfo(
              stages.filter((st) => st.taskId === t.id),
              t.stage,
            ),
            sourceLine: sourceLine(t.source, campaignRows.find((r) => r.id === t.campaignRowId)?.line ?? null),
          }
        : {}),
    };
  });
  // The board's cards and tab counts come from here, with the list's own filters (website, writer, search), so a card
  // never counts articles its tab does not show (owner report 2026-12-30: “upper 4 show … lakin ek bhi show nahi”).
  if (query.view === 'board') return { rows, total, counts, buckets: buckets(Object.fromEntries(grouped.map((g) => [g.status, Number(g.n)]))) };
  return { rows, total, counts };
}
