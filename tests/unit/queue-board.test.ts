import { beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';
import { createTask, createWebsite } from '../helpers/fixtures';
import {
  boardStatus,
  buckets,
  elapsed,
  estimate,
  initials,
  needsLine,
  photoLine,
  photoSummary,
  shortAgo,
  sourceLine,
  stepBar,
  stepDuration,
  stepInfo,
  stepText,
} from '@/lib/tasks/board-view';

/**
 * Owner request (2026-12-29, with a macOS-style mockup of the Article Queue): in the New UI the queue is a toolbar
 * (All | Running | Needs You | Drafts), four cards (Running, Needs you, Drafts today, Indexed this week), a list with
 * each article's step (“Images 9/17”), and a panel with the selected article's photo, numbers and steps. Every number
 * comes from the app's own records; a time still to come only from this computer's own finished runs.
 */
describe('what the board says', () => {
  it('each status has a short label and a dot colour', () => {
    expect(boardStatus('WRITING_ARTICLE')).toEqual({ label: 'Running', tone: 'blue' });
    expect(boardStatus('AWAITING_TITLE_APPROVAL')).toEqual({ label: 'Approve title', tone: 'orange' });
    expect(boardStatus('AWAITING_ARTICLE_APPROVAL')).toEqual({ label: 'Approve article', tone: 'orange' });
    expect(boardStatus('NEEDS_REVIEW')).toEqual({ label: 'Needs review', tone: 'orange' });
    expect(boardStatus('LOGIN_REQUIRED')).toEqual({ label: 'Sign-in needed', tone: 'orange' });
    expect(boardStatus('FAILED')).toEqual({ label: 'Failed', tone: 'red' });
    expect(boardStatus('DRAFT_CREATED')).toEqual({ label: 'Draft ready', tone: 'green' });
    expect(boardStatus('COMPLETED')).toEqual({ label: 'Verified', tone: 'green' });
    expect(boardStatus('QUEUED')).toEqual({ label: 'Queued', tone: 'gray' });
    expect(boardStatus('CANCELLED')).toEqual({ label: 'Cancelled', tone: 'gray' });
  });

  it('the step: the one the article is on, and how many of its steps are done (skipped ones count as done)', () => {
    const stages = [
      { key: 'TITLES', label: 'Titles', status: 'COMPLETED' },
      { key: 'CATEGORY', label: 'Category', status: 'SKIPPED' },
      { key: 'ARTICLE', label: 'Article', status: 'COMPLETED' },
      { key: 'IMAGES', label: 'Images', status: 'RUNNING' },
      { key: 'DRAFT', label: 'WordPress draft', status: 'PENDING' },
    ];
    expect(stepInfo(stages, 'IMAGES')).toEqual({ done: 3, total: 5, label: 'Images' });
    // No current step stored: the first one not done.
    expect(stepInfo(stages, null)).toEqual({ done: 3, total: 5, label: 'Images' });
    expect(stepInfo([], null)).toEqual({ done: 0, total: 0, label: null });
  });

  it('the Step column: the step name, “Draft #id”, “Verified”, or when a queued article starts', () => {
    const now = new Date(2026, 11, 29, 20, 0);
    const step = { done: 8, total: 17, label: 'Images' };
    expect(stepText({ status: 'PROCESSING_IMAGES', wpPostId: null, step }, now)).toBe('Images');
    expect(stepText({ status: 'DRAFT_CREATED', wpPostId: 5616, step }, now)).toBe('Draft #5616');
    expect(stepText({ status: 'DRAFT_CREATED', wpPostId: null, step }, now)).toBe('Draft ready');
    expect(stepText({ status: 'COMPLETED', wpPostId: 5616, step }, now)).toBe('Verified');
    expect(stepText({ status: 'QUEUED', wpPostId: null, job: { runAt: new Date(2026, 11, 29, 19, 59).toISOString() } }, now)).toBe('Waiting for a slot');
    expect(stepText({ status: 'QUEUED', wpPostId: null, job: { runAt: new Date(2026, 11, 29, 21, 30).toISOString() } }, now)).toBe('Starts 21:30');
    expect(stepText({ status: 'QUEUED', wpPostId: null, job: { runAt: new Date(2026, 11, 30, 9, 40).toISOString() } }, now)).toBe('Starts tomorrow 09:40');
    expect(stepText({ status: 'FAILED', wpPostId: null }, now)).toBe('—');
    expect(stepBar({ status: 'PROCESSING_IMAGES', step })).toEqual({ percent: 47, tone: 'blue' });
    expect(stepBar({ status: 'DRAFT_CREATED', step })).toEqual({ percent: 100, tone: 'green' });
    expect(stepBar({ status: 'QUEUED' })).toEqual({ percent: 0, tone: 'gray' });
  });

  it('times: “now”, “4 min”; “43 s”, “2 m 18 s”; “~30 s”, “~2 min” only from real runs; “6 min 12 s”', () => {
    const now = new Date('2026-12-29T20:00:00Z');
    expect(shortAgo('2026-12-29T19:59:30Z', now)).toBe('now');
    expect(shortAgo('2026-12-29T19:56:00Z', now)).toBe('4 min');
    expect(shortAgo('2026-12-29T18:30:00Z', now)).toBe('1 h');
    expect(shortAgo('2026-12-26T20:00:00Z', now)).toBe('3 d');
    expect(shortAgo(null, now)).toBe('—');
    expect(stepDuration(400)).toBe('<1 s');
    expect(stepDuration(43_000)).toBe('43 s');
    expect(stepDuration(138_000)).toBe('2 m 18 s');
    expect(stepDuration(3_900_000)).toBe('1 h 5 m');
    expect(stepDuration(null)).toBe('—');
    expect(estimate(31_000)).toBe('~30 s');
    expect(estimate(2_000)).toBe('~5 s');
    expect(estimate(84_000)).toBe('~1 min');
    expect(estimate(160_000)).toBe('~3 min');
    expect(estimate(undefined)).toBeNull();
    expect(elapsed(372_000)).toBe('6 min 12 s');
    expect(elapsed(3_720_000)).toBe('1 h 2 min');
  });

  it('the counts: “Needs you” is approvals, reviews, sign-in/pause and failed; “not finished” adds queued and running', () => {
    const b = buckets({ QUEUED: 2, WRITING_ARTICLE: 3, RESEARCHING: 1, AWAITING_TITLE_APPROVAL: 1, AWAITING_ARTICLE_APPROVAL: 1, NEEDS_REVIEW: 1, LOGIN_REQUIRED: 1, FAILED: 3, DRAFT_CREATED: 9, COMPLETED: 2, CANCELLED: 4 });
    expect(b).toEqual({ all: 28, queued: 2, running: 4, needs: 7, approvals: 2, review: 1, paused: 1, failed: 3, draft: 11, cancelled: 4, unfinished: 13 });
    expect(needsLine(b)).toBe('3 failed · 2 approvals');
    expect(needsLine({ approvals: 1, review: 1, paused: 0, failed: 0 })).toBe('1 approval · 1 review');
    expect(needsLine({ approvals: 0, review: 0, paused: 0, failed: 0 })).toBe('Nothing waiting');
  });

  it('photos: the source photos are counted (not the rendered image with text), an uploaded one is shown first', () => {
    const a = (id: string, role: string, origin: string, status = 'READY') => ({ id, role, origin, status });
    expect(photoSummary([a('f', 'FEATURED', 'RENDERED', 'UPLOADED'), a('g1', 'GALLERY', 'CHATGPT'), a('g2', 'GALLERY', 'CHATGPT'), a('w', 'GALLERY', 'WIKIMEDIA'), a('x', 'GALLERY', 'CHATGPT', 'REJECTED'), a('l', 'LOGO', 'UPLOADED')])).toEqual({ count: 3, origin: 'from ChatGPT', showId: 'g1' });
    expect(photoSummary([a('g1', 'GALLERY', 'CHATGPT'), a('u', 'UPLOAD', 'UPLOADED')]).showId).toBe('u');
    // Only the rendered featured image: it is shown, but no photo is counted.
    expect(photoSummary([a('f', 'FEATURED', 'RENDERED', 'UPLOADED')])).toEqual({ count: 0, origin: null, showId: 'f' });
    expect(photoSummary([])).toEqual({ count: 0, origin: null, showId: null });
    expect(photoLine({ count: 3, origin: 'from ChatGPT' })).toBe('3 from ChatGPT');
    expect(photoLine({ count: 0, origin: null })).toBe('None yet');
  });

  it('a tab counts its own kinds (Review / approval has both)', async () => {
    const { groupTotal } = await import('@/lib/tasks/board-view');
    const b = buckets({ QUEUED: 2, WRITING_ARTICLE: 3, AWAITING_TITLE_APPROVAL: 1, NEEDS_REVIEW: 1, LOGIN_REQUIRED: 1, FAILED: 3, DRAFT_CREATED: 9, CANCELLED: 4 });
    expect(['all', 'running', 'needs', 'draft', 'queued', 'review', 'paused', 'failed', 'cancelled'].map((g) => groupTotal(b, g as never))).toEqual([24, 3, 6, 9, 2, 2, 1, 3, 4]);
  });

  it('a title-less row says where it came from; a photo placeholder shows initials', () => {
    expect(sourceLine('BULK', 9)).toBe('Bulk campaign · line 9');
    expect(sourceLine('BULK', null)).toBe('Bulk campaign');
    expect(sourceLine('WORKFLOW', null)).toBe('Workflow');
    expect(sourceLine('SINGLE', null)).toBe('Single article');
    expect(initials('Hazel Vorice McCord')).toBe('HM');
    expect(initials('Zendaya')).toBe('Z');
  });
});

let client: PrismaClient;
let site1 = '';
let site2 = '';
const ids: Record<string, string> = {};

beforeAll(async () => {
  ({ client } = await setupTestDb());
  site1 = (await createWebsite(client, { name: 'Techeflux' })).id;
  site2 = (await createWebsite(client, { name: 'Gossip Time' })).id;
  const add = async (name: string, site: string, status: string, moduleKey = 'celebrity2-writer') => (ids[name] = (await createTask(client, site, { keyword: name, status, moduleKey })).id);
  await add('Hazel Vorice McCord', site1, 'PROCESSING_IMAGES');
  await add('Anna McEnroe', site1, 'QUEUED');
  await add('Peter Kraus', site1, 'DRAFT_CREATED');
  await add('Yesterday Draft', site1, 'DRAFT_CREATED');
  await add('Fall Ideas', site2, 'NEEDS_REVIEW', 'tigram-writer');
  await add('Backup Guide', site2, 'AWAITING_ARTICLE_APPROVAL', 'tigram-writer');
  await add('Broken One', site2, 'FAILED', 'tigram-writer');
  await add('Old Cancelled', site2, 'CANCELLED', 'tigram-writer');

  // Hazel: 4 of 6 steps done (one skipped), at Images; a photo from ChatGPT; words from the SEO check.
  const steps: [string, string, string, number | null][] = [
    ['TITLES', 'Titles', 'COMPLETED', 43_000],
    ['CATEGORY', 'Category', 'SKIPPED', null],
    ['ARTICLE', 'Article', 'COMPLETED', 138_000],
    ['LINKS', 'Link check', 'COMPLETED', 5_000],
    ['IMAGES', 'Images', 'RUNNING', null],
    ['WORDPRESS_DRAFT', 'WordPress draft', 'PENDING', null],
  ];
  for (const [i, [key, label, status, durationMs]] of steps.entries())
    await client.articleStage.create({ data: { taskId: ids['Hazel Vorice McCord'], key, label, kind: 'local', position: i, status, durationMs, message: key === 'IMAGES' ? 'collecting photos…' : null } });
  // The usual time of the WordPress draft step: three finished runs on other articles (31 s median).
  for (const [n, ms] of [30_000, 31_000, 45_000].entries()) {
    const other = await createTask(client, site2, { keyword: `Other ${n}`, status: 'COMPLETED' });
    await client.articleStage.create({ data: { taskId: other.id, key: 'WORDPRESS_DRAFT', label: 'WordPress draft', kind: 'wordpress', position: 0, status: 'COMPLETED', durationMs: ms, completedAt: new Date() } });
  }
  await client.mediaAsset.create({ data: { taskId: ids['Hazel Vorice McCord'], role: 'GALLERY', origin: 'CHATGPT', filePath: 'media/x.jpg', sha256: 'abc', status: 'READY' } });
  await client.articleTask.update({ where: { id: ids['Hazel Vorice McCord'] }, data: { stage: 'IMAGES', selectedTitle: 'Who Was Hazel Vorice McCord?', startedAt: new Date(Date.now() - 372_000), metrics: JSON.stringify({ seo: { words: 1840 } }), seoScore: 92 } });

  // A bulk campaign row (line 9).
  const campaign = await client.campaign.create({ data: { name: 'C', websiteId: site1, inputText: '', format: 'lines', routerVersion: '1' } });
  const row = await client.campaignRow.create({ data: { campaignId: campaign.id, position: 8, line: 9, raw: 'Anna McEnroe', keyword: 'Anna McEnroe', normalizedKeyword: 'anna mcenroe', status: 'QUEUED' } });
  await client.articleTask.update({ where: { id: ids['Anna McEnroe'] }, data: { source: 'BULK', campaignId: campaign.id, campaignRowId: row.id } });

  // Drafts: one made 11 minutes after it started, today; one made yesterday but touched today (not counted).
  const today = new Date();
  await client.articleTask.update({ where: { id: ids['Peter Kraus'] }, data: { startedAt: new Date(today.getTime() - 20 * 60_000), wpDraftAt: new Date(today.getTime() - 9 * 60_000), wpPostId: 5616 } });
  await client.articleTask.update({ where: { id: ids['Yesterday Draft'] }, data: { startedAt: new Date(today.getTime() - 50 * 3_600_000), wpDraftAt: new Date(today.getTime() - 49 * 3_600_000) } });

  // A ChatGPT tab busy, workflow indexing (one this week, one older, two waiting).
  await client.queueJob.create({ data: { queue: 'chatgpt', kind: 'chatgpt.ask', taskId: ids['Hazel Vorice McCord'], status: 'ACTIVE', idempotencyKey: 'busy-1' } });
  const wf = await client.workflow.create({ data: { websiteId: site1, name: 'W' } });
  const kw = (keyword: string, status: string, position: number) => client.workflowKeyword.create({ data: { workflowId: wf.id, keyword, normalizedKeyword: keyword.toLowerCase(), position, status } });
  await kw('Indexed Now', 'INDEXED', 1);
  const old = await kw('Indexed Old', 'INDEXED', 2);
  await client.$executeRawUnsafe(`UPDATE "WorkflowKeyword" SET "updatedAt" = ${Date.now() - 9 * 86_400_000} WHERE "id" = '${old.id}'`);
  await kw('Waiting 1', 'INDEXING_REQUESTED', 3);
  await kw('Waiting 2', 'INDEXING_REQUESTED', 4);
});

describe('the board’s data', () => {
  it('the list in board view gives each row its step and source line; the plain list does not', async () => {
    const q = await import('@/lib/tasks/query');
    const board = await q.listTasks(q.taskListQuerySchema.parse({ view: 'board', websiteId: site1 }));
    const hazel = board.rows.find((r) => r.keyword === 'Hazel Vorice McCord')!;
    expect(hazel.step).toEqual({ done: 4, total: 6, label: 'Images' });
    expect(hazel.sourceLine).toBe('Single article');
    expect(board.rows.find((r) => r.keyword === 'Anna McEnroe')!.sourceLine).toBe('Bulk campaign · line 9');
    expect(board.rows.find((r) => r.keyword === 'Anna McEnroe')!.step).toEqual({ done: 0, total: 0, label: null });
    const plain = await q.listTasks(q.taskListQuerySchema.parse({ websiteId: site1 }));
    expect(plain.rows.every((r) => r.step === undefined && r.sourceLine === undefined)).toBe(true);
  });

  it('the Needs You tab lists the articles waiting for the owner, and its count matches', async () => {
    const q = await import('@/lib/tasks/query');
    const res = await q.listTasks(q.taskListQuerySchema.parse({ view: 'board', group: 'needs' }));
    expect(res.rows.map((r) => r.keyword).sort()).toEqual(['Backup Guide', 'Broken One', 'Fall Ideas']);
    expect(res.total).toBe(3);
    expect(res.counts.needs).toBe(3);
  });

  it('the cards: running, needs you, drafts made today (with their average time), indexed this week', async () => {
    const { boardSummary } = await import('@/lib/tasks/board');
    const now = new Date();
    // “Today” is the owner's day; here the last hour (the same rule, whatever the time the test runs).
    const since = new Date(now.getTime() - 3_600_000);
    // Both drafts were touched just now; only the one made in this window counts.
    await client.articleTask.update({ where: { id: ids['Yesterday Draft'] }, data: { message: 'touched today' } });
    const s = await boardSummary(since, now);
    expect(s.counts).toMatchObject({ running: 1, needs: 3, approvals: 1, review: 1, failed: 1, queued: 1, unfinished: 5 });
    expect(s.chatgptBusy).toBe(1);
    expect(s.draftsToday).toEqual({ count: 1, avgMs: 11 * 60_000 });
    expect(s.indexing).toEqual({ indexedWeek: 1, waiting: 2, searchConsole: false });
    expect(s.worker).toBe('offline');
    expect(s.backoff).toBeNull();
  });

  // Owner report 2026-12-30 (Article Queue · Pairmagazine, Needs You): “upper 4 show krva rha ha lakin ek bhi show nahi
  // ho rha”. The cards counted every website while the list showed the chosen one.
  it('a card never counts an article its tab does not show: for every website and every tab, the count is the list', async () => {
    const q = await import('@/lib/tasks/query');
    const { groupTotal } = await import('@/lib/tasks/board-view');
    const groups = ['all', 'running', 'needs', 'draft', 'queued', 'review', 'paused', 'failed', 'cancelled'] as const;
    for (const websiteId of [undefined, site1, site2])
      for (const moduleKey of [undefined, 'tigram-writer'])
        for (const group of groups) {
          const res = await q.listTasks(q.taskListQuerySchema.parse({ view: 'board', websiteId, moduleKey, group, limit: 500 }));
          const what = `${websiteId === site1 ? 'Techeflux' : websiteId === site2 ? 'Gossip Time' : 'every website'} · ${moduleKey ?? 'every writer'} · ${group}`;
          expect(groupTotal(res.buckets!, group), what).toBe(res.total);
          expect(res.rows.length, what).toBe(res.total);
        }
    // The owner's case: the chosen website has nothing waiting, the others have 3.
    const site = await q.listTasks(q.taskListQuerySchema.parse({ view: 'board', websiteId: site1, group: 'needs' }));
    expect(site.buckets).toMatchObject({ needs: 0, running: 1, queued: 1 });
    expect(site.rows).toEqual([]);
    const other = await q.listTasks(q.taskListQuerySchema.parse({ view: 'board', websiteId: site2, group: 'needs' }));
    expect(other.buckets!.needs).toBe(3);
    expect(other.rows).toHaveLength(3);
    // The plain list (Legacy) answers as before.
    expect((await q.listTasks(q.taskListQuerySchema.parse({ websiteId: site1 }))).buckets).toBeUndefined();
  });

  it('the cards follow the website (drafts today, indexing); the summary still says how many need you everywhere', async () => {
    const { boardSummary } = await import('@/lib/tasks/board');
    const now = new Date();
    const since = new Date(now.getTime() - 3_600_000);
    const one = await boardSummary(since, now, { websiteId: site1 });
    expect(one.counts.needs).toBe(3); // every website: “3 on other websites”
    expect(one.draftsToday).toEqual({ count: 1, avgMs: 11 * 60_000 });
    expect(one.indexing).toMatchObject({ indexedWeek: 1, waiting: 2 });
    const two = await boardSummary(since, now, { websiteId: site2 });
    expect(two.draftsToday).toEqual({ count: 0, avgMs: null });
    expect(two.indexing).toMatchObject({ indexedWeek: 0, waiting: 0 });
    expect((await boardSummary(since, now, { websiteId: site1, moduleKey: 'tigram-writer' })).draftsToday.count).toBe(0);
    expect((await boardSummary(since, now, { q: 'Peter' })).draftsToday.count).toBe(1);
    expect((await boardSummary(since, now, { q: 'Nobody' })).draftsToday.count).toBe(0);
  });

  it('the summary address takes the board’s filters and refuses odd ones', async () => {
    const { GET } = await import('../../app/api/tasks/summary/route');
    const ask = (query: string) => GET(new Request(`http://127.0.0.1:3000/api/tasks/summary?${query}`, { headers: { host: '127.0.0.1:3000' } }));
    const ok = await ask(`websiteId=${site2}`);
    expect(ok.status).toBe(200);
    expect((await ok.json()).draftsToday.count).toBe(0);
    expect((await ask(`websiteId=${'x'.repeat(41)}`)).status).toBe(400);
  });

  it('the side menu: the counts, the websites (most articles first) and the status', async () => {
    const { shellStatus } = await import('@/lib/tasks/board');
    const s = await shellStatus();
    expect(s.queue).toEqual({ unfinished: 5, needs: 3 });
    expect(s.websites.map((w) => [w.name, w.count])).toEqual([
      ['Gossip Time', 7],
      ['Techeflux', 4],
    ]);
    expect(s).toMatchObject({ worker: 'offline', chatgpt: { state: 'never', tabs: 0 }, searchConsole: false });
  });

  it('the panel: title, words, photos, every step with its time, and the usual time of steps still to come', async () => {
    const { taskGlance } = await import('@/lib/tasks/board');
    const g = (await taskGlance(ids['Hazel Vorice McCord']))!;
    expect(g).toMatchObject({ keyword: 'Hazel Vorice McCord', title: 'Who Was Hazel Vorice McCord?', websiteName: 'Techeflux', writer: 'Celebrity 2', language: 'English', country: 'United States', status: 'PROCESSING_IMAGES', group: 'running', words: 1840, seoScore: 92, rankMathScore: null, finishedAt: null });
    expect(g.photos).toMatchObject({ count: 1, origin: 'from ChatGPT' });
    expect(g.stages.map((s) => [s.label, s.status, s.durationMs])).toEqual([
      ['Titles', 'COMPLETED', 43_000],
      ['Category', 'SKIPPED', null],
      ['Article', 'COMPLETED', 138_000],
      ['Link check', 'COMPLETED', 5_000],
      ['Images', 'RUNNING', null],
      ['WordPress draft', 'PENDING', null],
    ]);
    expect(g.stages[4].message).toBe('collecting photos…');
    // Only steps still to come get an estimate, and only from 3 or more finished runs elsewhere.
    expect(g.estimates).toEqual({ WORDPRESS_DRAFT: 31_000 });
    const draft = (await taskGlance(ids['Peter Kraus']))!;
    expect(draft.finishedAt).not.toBeNull();
    expect(draft.words).toBeNull();
    expect(await taskGlance('missing')).toBeNull();
  });

  it('the endpoints answer the dashboard, and an unknown article is “not found”', async () => {
    const headers = { host: '127.0.0.1:3000' };
    const glance = await import('../../app/api/tasks/[id]/glance/route');
    const ok = await glance.GET(new Request(`http://127.0.0.1:3000/api/tasks/${ids['Broken One']}/glance`, { headers }), { params: Promise.resolve({ id: ids['Broken One'] }) });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { status: string }).status).toBe('FAILED');
    const missing = await glance.GET(new Request('http://127.0.0.1:3000/api/tasks/nope/glance', { headers }), { params: Promise.resolve({ id: 'nope' }) });
    expect(missing.status).toBe(404);
    const summary = await import('../../app/api/tasks/summary/route');
    const s = await summary.GET(new Request('http://127.0.0.1:3000/api/tasks/summary?since=not-a-date', { headers }));
    expect(s.status).toBe(200);
    const shell = await import('../../app/api/shell/route');
    const sh = await shell.GET(new Request('http://127.0.0.1:3000/api/shell', { headers }));
    expect(((await sh.json()) as { queue: { needs: number } }).queue.needs).toBe(3);
    // Only requests addressed to this computer are answered (a page renamed to look local, DNS rebinding, is refused).
    const foreign = await shell.GET(new Request('http://evil.example/api/shell', { headers: { host: 'evil.example' } }));
    expect(foreign.status).toBe(403);
  });
});
