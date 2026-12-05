import { beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';

/**
 * Owner report (2026-12-05): “kabhi kabhi ya hota ke jo mare custom writers han vo use nahi hote, builtin use hote ha”.
 * The workflow's writer (Workflow settings → Writer: “Celebrity 2 for every keyword”) replaced every keyword's writer,
 * also the owner's own writer chosen for that keyword, while the queue kept showing the chosen one.
 */
let client: PrismaClient;
let wf: typeof import('@/lib/workflow/service');
let sched: typeof import('@/lib/workflow/scheduler');
let siteId: string;

const NOW = new Date('2026-10-14T05:00:00Z'); // 10:00 AM in Karachi
const kw = (keyword: string) => client.workflowKeyword.findFirstOrThrow({ where: { keyword } });
const taskOf = async (keyword: string) => client.articleTask.findUniqueOrThrow({ where: { id: (await kw(keyword)).taskId! } });

/** One of the owner's writers, made active (its readiness test is covered in custom-writers.test.ts). */
async function ownWriter(name: string, routing?: string[]) {
  const store = await import('@/lib/writers/store');
  const w = await store.createCustomWriter({ name, startFrom: 'celebrity2-writer' });
  if (routing) {
    const detail = await store.getCustomWriter(w.key);
    await store.updateCustomWriter(w.key, { config: { ...detail.writer.config, routing: { contains: routing, personKeywords: true } } });
  }
  await client.customWriter.update({ where: { key: w.key }, data: { status: 'ACTIVE' } });
  await store.ensureCustomWriters({ force: true });
  return w.key;
}

beforeAll(async () => {
  ({ client } = await setupTestDb());
  const { seedAll } = await import('@/lib/seed');
  await seedAll(client);
  wf = await import('@/lib/workflow/service');
  sched = await import('@/lib/workflow/scheduler');
  const websites = await import('@/lib/websites');
  siteId = (await websites.createWebsite({ name: 'Techeflux', publicUrl: 'https://techeflux.example', language: 'en', targetCountry: 'United States', timezone: 'America/New_York' })).id;
  await client.category.createMany({
    data: [
      { websiteId: siteId, externalId: 1, name: 'Uncategorized', slug: 'uncategorized' },
      { websiteId: siteId, externalId: 2, name: 'Celebrity', slug: 'celebrity' },
    ],
  });
});

describe("the owner's writers are used (owner report 2026-12-05)", () => {
  it('a writer chosen for a keyword, or given by the writer’s own keywords, is used; the workflow’s writer takes the rest', async () => {
    const mine = await ownWriter('My Celebrity Writer', ['family tree']);
    // Workflow settings → Writer: Celebrity 2 for every keyword.
    await wf.saveWorkflow(siteId, { active: true, writerPreference: 'celebrity2-writer', slots: ['9:00 AM', '3:00 PM'], weekdays: [], writeAheadHours: 0, maxBacklog: 10, imagesOverride: 'off', requestIndexing: false, maxRetries: 2 });
    const text = 'buster timothy miller\nleonie hemsworth\nsoros family tree\nhow to install wordpress\nwhat is seo';
    // buster: the owner's writer chosen; what is seo: Tigram chosen, the same as detected; the rest not chosen.
    await wf.addKeywords(siteId, { text, writers: { '1': mine, '5': 'TIGRAM' } });
    expect((await kw('what is seo')).detectionSource).toBe('OVERRIDE');
    expect((await kw('soros family tree')).detectionSource).toBe('WRITER_RULE');

    // The queue shows the writer each keyword will be written with, and where that comes from.
    const before = await wf.workflowView(siteId);
    const shown = Object.fromEntries(before.keywords.map((k) => [k.keyword, [k.writer, k.writerFrom]]));
    expect(shown).toEqual({
      'buster timothy miller': [mine, 'keyword'],
      'leonie hemsworth': ['celebrity2-writer', 'workflow'],
      'soros family tree': [mine, 'keyword'],
      'how to install wordpress': ['celebrity2-writer', 'workflow'],
      'what is seo': ['tigram-writer', 'keyword'],
    });

    expect((await sched.schedulerTick(NOW)).started).toBe(5);
    expect((await taskOf('buster timothy miller')).moduleKey).toBe(mine);
    expect((await taskOf('soros family tree')).moduleKey).toBe(mine);
    expect((await taskOf('what is seo')).moduleKey).toBe('tigram-writer');
    expect((await taskOf('leonie hemsworth')).moduleKey).toBe('celebrity2-writer');
    expect((await taskOf('how to install wordpress')).moduleKey).toBe('celebrity2-writer');
    // The article says why it has its writer.
    const route = (t: { routeDecision: string }) => JSON.parse(t.routeDecision) as { source: string; moduleKey: string };
    expect(route(await taskOf('buster timothy miller'))).toMatchObject({ source: 'OVERRIDE', moduleKey: mine });
    expect(route(await taskOf('leonie hemsworth'))).toMatchObject({ source: 'WORKFLOW', moduleKey: 'celebrity2-writer' });

    // Once started, the queue shows the article's own writer.
    const after = await wf.workflowView(siteId);
    expect(after.keywords.find((k) => k.keyword === 'buster timothy miller')).toMatchObject({ writer: mine, writerFrom: 'article' });
  });

  it('with no workflow writer, an undecided keyword still waits for the owner (never a built-in by itself)', async () => {
    await wf.saveWorkflow(siteId, { active: true, writerPreference: 'AUTO', slots: ['9:00 AM', '3:00 PM'], weekdays: [], writeAheadHours: 0, maxBacklog: 20, imagesOverride: 'off', requestIndexing: false, maxRetries: 2 });
    await wf.addKeywords(siteId, { text: 'lyzel williams' });
    await sched.schedulerTick(NOW);
    expect(await kw('lyzel williams')).toMatchObject({ status: 'WAITING', writerType: 'UNKNOWN', lastError: 'Choose a writer for this keyword.' });
    const view = await wf.workflowView(siteId);
    expect(view.keywords.find((k) => k.keyword === 'lyzel williams')).toMatchObject({ writer: null, writerFrom: null });
  });

  it('a writer with a long name can be chosen on the queue (Change writer) and in Add keywords', async () => {
    const long = await ownWriter('Celebrity Family Profile Writer for German Sites');
    expect(long.length).toBeGreaterThan(40);
    await wf.addKeywords(siteId, { text: 'morgan carey\nandrea soros', writers: { '2': long } });
    expect((await kw('andrea soros')).writerType).toBe(long);
    const m = await kw('morgan carey');
    await wf.keywordAction(siteId, { keywordIds: [m.id], action: 'writer', writer: long });
    expect(await kw('morgan carey')).toMatchObject({ writerType: long, detectionSource: 'OVERRIDE' });
  });
});
