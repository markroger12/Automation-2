import { beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';
import { makeDriver } from '../helpers/drive';

/**
 * Owner request (2026-12-26, a screenshot of the queue's selection bar): “Regenerate” one step for many articles at
 * once. The same as the article page's Regenerate, only for the selected articles; an article whose writer has no
 * such step, or that has not reached it, is skipped with a reason.
 */
let client: PrismaClient;
let site: string;
let gardening: string;

beforeAll(async () => {
  ({ client } = await setupTestDb());
  const { seedAll } = await import('@/lib/seed');
  await seedAll(client);
  const { registerBuiltInPipelines } = await import('@/worker/pipelines');
  registerBuiltInPipelines();
  const websites = await import('@/lib/websites');
  site = (await websites.createWebsite({ name: 'Celeb News', publicUrl: 'https://celeb.example', language: 'en', targetCountry: 'United States', timezone: 'UTC' })).id;
  await client.category.create({ data: { websiteId: site, externalId: 7, name: 'Celebrity', slug: 'celebrity' } });
  gardening = (await client.category.create({ data: { websiteId: site, externalId: 8, name: 'Gardening', slug: 'gardening' } })).id;
  // Not a real WordPress install: each article runs completely and waits at the WordPress draft step.
  await client.browserProfile.updateMany({ data: { sessionState: 'LOGIN_REQUIRED' } });
});

describe('Regenerate a step for the selected articles', () => {
  it('lists the steps with how many articles have reached each, regenerates the ready ones and skips the rest with a reason', async () => {
    const create = await import('@/lib/tasks/create');
    const actions = await import('@/lib/tasks/actions');
    const { drive } = makeDriver(client);
    const celeb = (await create.createArticleTask({ moduleKey: 'celebrity-writer', keyword: 'Heidi Klum daughter', websiteId: site, options: { images: 'off' }, idempotencyKey: 'regen:celeb' }, { source: 'SINGLE' })).task;
    const tigram = (await create.createArticleTask({ moduleKey: 'tigram-writer', keyword: 'How to grow tomatoes on a balcony', websiteId: site, categoryId: gardening, options: { images: 'off' }, idempotencyKey: 'regen:tigram' }, { source: 'SINGLE' })).task;
    // Not started yet: no step has run.
    const waiting = (await create.createArticleTask({ moduleKey: 'tigram-writer', keyword: 'How to repot a cactus', websiteId: site, categoryId: gardening, options: { images: 'off' }, idempotencyKey: 'regen:waiting' }, { source: 'SINGLE', enqueue: false })).task;
    expect((await drive(celeb.id)).status).toBe('LOGIN_REQUIRED');
    expect((await drive(tigram.id)).status).toBe('LOGIN_REQUIRED');

    const { total, steps } = await actions.regenerableSteps([celeb.id, tigram.id, waiting.id]);
    expect(total).toBe(3);
    const by = (key: string) => steps.find((s) => s.key === key)!;
    // Both writers have Internal links; both finished articles have reached it, the waiting one has not.
    expect(by('INTERNAL_LINKS')).toMatchObject({ label: 'Internal links', has: 3, ready: 2, failed: 0 });
    expect(by('INTERNAL_LINKS').plan[0]).toBe('Internal links');
    expect(by('INTERNAL_LINKS').plan).toContain('Assembly');
    // Steps that only run once (the duplicate check, the WordPress draft) are not offered.
    expect(steps.map((s) => s.key)).not.toContain('WORDPRESS_DRAFT');
    expect(steps.map((s) => s.key)).not.toContain('PRECHECK');

    const before = await client.articleStage.findFirstOrThrow({ where: { taskId: celeb.id, key: 'INTERNAL_LINKS' } });
    await actions.regenerateFromQueue(celeb.id, 'INTERNAL_LINKS');
    await expect(actions.regenerateFromQueue(tigram.id, 'WORDPRESS_DRAFT')).rejects.toThrow(/cannot be regenerated directly/);
    await expect(actions.regenerateFromQueue(tigram.id, 'FACT_CHECK')).rejects.toThrow(/the Tigram Article Writer has no such step/);
    await expect(actions.regenerateFromQueue(waiting.id, 'INTERNAL_LINKS')).rejects.toThrow(/Internal links has not run yet \(Retry continues the article\)/);

    // The regenerated article runs that step again (the earlier result kept as a revision) and settles again.
    const t = await client.articleTask.findUniqueOrThrow({ where: { id: celeb.id } });
    expect(t.status).toBe('QUEUED');
    expect(t.message).toMatch(/^Regenerating Internal links and \d+ dependent stage/);
    expect(await client.articleStageRevision.count({ where: { stageId: before.id, reason: 'regenerate:INTERNAL_LINKS' } })).toBe(1);
    expect((await drive(celeb.id)).status).toBe('LOGIN_REQUIRED');
    const after = await client.articleStage.findFirstOrThrow({ where: { taskId: celeb.id, key: 'INTERNAL_LINKS' } });
    expect(after.status).toBe('COMPLETED');
    expect(after.completedAt!.getTime()).toBeGreaterThan(before.completedAt!.getTime());
    // The other articles were not touched.
    expect((await client.articleTask.findUniqueOrThrow({ where: { id: tigram.id } })).status).toBe('LOGIN_REQUIRED');
    expect((await client.articleTask.findUniqueOrThrow({ where: { id: waiting.id } })).status).toBe('QUEUED');
  });
});
