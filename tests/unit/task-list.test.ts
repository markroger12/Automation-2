import { beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';
import { createTask, createWebsite } from '../helpers/fixtures';

/**
 * Owner report (2026-12-28): on the Article Queue every filter took a while to update. The list now finds its page
 * and the tab counts in one small index (`ArticleTask_list_idx`), never in the rows that hold the article text. These
 * tests prove it gives exactly what the plain query gave, for every filter, sort and page, and that it stays on the
 * index.
 */
let client: PrismaClient;
let q: typeof import('@/lib/tasks/query');
const sites: string[] = [];
let campaignId = '';

const GROUPS = ['all', 'queued', 'running', 'review', 'paused', 'draft', 'failed', 'cancelled', 'active', 'needs'] as const;
const SORTS = ['updated', 'created', 'keyword', 'status', 'seo'] as const;
const SORT_KEY = { updated: 'updatedAt', created: 'createdAt', keyword: 'keyword', status: 'status', seo: 'seoScore' } as const;

/** What the plain Prisma query gives (the reference). */
async function reference(input: Record<string, unknown>) {
  const query = q.taskListQuerySchema.parse(input);
  const where = q.taskWhere(query);
  const ids = (await client.articleTask.findMany({ where, orderBy: [{ [SORT_KEY[query.sort]]: query.dir }, { id: query.dir }], take: query.limit, skip: query.offset, select: { id: true } })).map((t) => t.id);
  const total = await client.articleTask.count({ where });
  const counts: Record<string, number> = { all: 0, queued: 0, running: 0, review: 0, paused: 0, draft: 0, failed: 0, cancelled: 0 };
  const { statusGroup } = await import('@/lib/domain');
  for (const g of await client.articleTask.groupBy({ by: ['status'], _count: { _all: true }, where: q.taskWhere({ ...query, group: 'all' }) })) {
    counts[statusGroup(g.status)] += g._count._all;
    counts.all += g._count._all;
  }
  // Owner request 2026-12-29 (the New UI board): “Needs you” is review, paused and failed together.
  counts.needs = counts.review + counts.paused + counts.failed;
  return { ids, total, counts };
}

async function listed(input: Record<string, unknown>) {
  const res = await q.listTasks(q.taskListQuerySchema.parse(input));
  return { ids: res.rows.map((r) => r.id), total: res.total, counts: res.counts };
}

beforeAll(async () => {
  ({ client } = await setupTestDb());
  q = await import('@/lib/tasks/query');
  for (let i = 0; i < 2; i++) sites.push((await createWebsite(client)).id);
  campaignId = (await client.campaign.create({ data: { name: 'C', websiteId: sites[0], inputText: '', format: 'lines', routerVersion: '1' } })).id;
  const statuses = ['QUEUED', 'WRITING_ARTICLE', 'NEEDS_REVIEW', 'PAUSED', 'LOGIN_REQUIRED', 'DRAFT_CREATED', 'COMPLETED', 'FAILED', 'CANCELLED', 'RESEARCHING', 'AWAITING_TITLE_APPROVAL'];
  const writers = ['celebrity-writer', 'tigram-writer', 'safe-bio-writer'];
  const base = Date.UTC(2026, 10, 1);
  for (let i = 0; i < 99; i++) {
    const t = await createTask(client, sites[i % 2], { keyword: i % 7 === 0 ? `50%_off deal ${i}` : `Person ${i}`, moduleKey: writers[i % 3], status: statuses[i % statuses.length] });
    await client.articleTask.update({
      where: { id: t.id },
      data: {
        selectedTitle: i % 5 === 0 ? `Who is Person ${i}?` : null,
        seoTitle: i % 6 === 0 ? `Zeta guide ${i}` : null,
        seoScore: i % 4 === 0 ? null : (i * 37) % 100,
        source: i % 3 === 0 ? 'CAMPAIGN' : 'SINGLE',
        campaignId: i % 3 === 0 ? campaignId : null,
        createdAt: new Date(base + (i % 30) * 86_400_000),
        // The article text that made every filter slow.
        bodyHtml: `<p>${'x'.repeat(20_000)}</p>`,
      },
    });
  }
  // Equal update times, so the order of equal values (by id) is checked too.
  await client.$executeRawUnsafe(`UPDATE "ArticleTask" SET "updatedAt" = ${base} WHERE rowid % 3 = 0`);
});

describe('the Article Queue list', () => {
  it('gives exactly the rows, totals and tab counts of the plain query, for every filter, sort and page', async () => {
    const filters: Record<string, unknown>[] = [
      {},
      { websiteId: sites[0] },
      { moduleKey: 'tigram-writer' },
      { websiteId: sites[1], moduleKey: 'safe-bio-writer' },
      { q: 'person 1' },
      { q: 'zeta' },
      { q: 'Who is' },
      { source: 'CAMPAIGN' },
      { campaignId },
      { from: new Date(Date.UTC(2026, 10, 5)).toISOString(), to: new Date(Date.UTC(2026, 10, 20, 23, 59, 59)).toISOString() },
      { from: 'not a date' },
    ];
    let checked = 0;
    for (const f of filters) {
      for (const group of GROUPS) {
        for (const sort of SORTS) {
          for (const dir of ['asc', 'desc']) {
            for (const offset of [0, 7]) {
              const input = { ...f, group, sort, dir, limit: 7, offset };
              expect(await listed(input), JSON.stringify(input)).toEqual(await reference(input));
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(filters.length * GROUPS.length * SORTS.length * 4);
    // The rows themselves are complete (website name, jobs, keywords).
    const page = await q.listTasks(q.taskListQuerySchema.parse({ limit: 3 }));
    expect(page.rows[0]).toMatchObject({ websiteName: expect.any(String), secondaryKeywords: [], job: null });
  });

  it('searches the typed text as it is (% and _ are not wildcards)', async () => {
    const found = await listed({ q: '50%_off', limit: 500 });
    expect(found.total).toBe(15);
    const rows = (await q.listTasks(q.taskListQuerySchema.parse({ q: '%', limit: 500 }))).rows;
    expect(rows.length).toBe(15);
    expect(rows.every((r) => r.keyword.includes('%'))).toBe(true);
    expect((await listed({ q: '_', limit: 500 })).total).toBe(15);
  });

  it('reads only the list index, never the rows with the article text (for every filter and sort)', async () => {
    for (const f of [{}, { websiteId: sites[0], group: 'draft' }, { moduleKey: 'tigram-writer', group: 'active', q: 'x' }, { campaignId, source: 'CAMPAIGN', from: '2026-11-02', to: '2026-11-09' }]) {
      for (const sort of SORTS) {
        const query = q.taskListQuerySchema.parse({ ...f, sort });
        for (const sql of [q.pageIdsSql(query), q.statusCountsSql(query)]) {
          const plan = (await client.$queryRawUnsafe<{ detail: string }[]>(`EXPLAIN QUERY PLAN ${sql.sql}`, ...sql.values)).map((r) => r.detail);
          expect(plan.filter((d) => /ArticleTask/.test(d)), `${JSON.stringify(f)} ${sort}: ${plan.join('; ')}`).toEqual([expect.stringMatching(/USING COVERING INDEX ArticleTask_list_idx/)]);
        }
      }
    }
  });
});
