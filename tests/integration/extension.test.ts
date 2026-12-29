import net from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';
import { createTask, createWebsite } from '../helpers/fixtures';
import { configureTestBrowser } from '../helpers/browser';
import { startAgentServer } from '../helpers/agent-server';
import { launchWithExtension, waitFor } from '../helpers/extension';
import type { FakeChatGptConfig } from '../fixtures/fake-chatgpt';

declare const chrome: { tabs: { remove: (id: number) => Promise<void> }; storage: { local: { get: (k: string) => Promise<Record<string, unknown>> } } };

/**
 * Loads the ACTUAL unpacked extension into Chromium against a FAKE ChatGPT
 * page (tests/fixtures/fake-chatgpt). These are not live ChatGPT tests.
 */

let client: PrismaClient;
let server: Awaited<ReturnType<typeof startAgentServer>>;
let key: string;
let jobs: typeof import('@/lib/chatgpt/jobs');
let fake: FakeChatGptConfig = {};
let browser: Awaited<ReturnType<typeof launchWithExtension>> | null = null;
let siteId: string;

async function request(prompt: string, opts: { conversationUrl?: string | null; newChat?: boolean; expectImages?: boolean; expectGallery?: boolean; webSearch?: boolean; attachments?: { mediaAssetId: string; name: string; mime: string }[] } = {}) {
  const task = await createTask(client, siteId, { keyword: prompt.slice(0, 30) });
  if (opts.conversationUrl) await client.articleTask.update({ where: { id: task.id }, data: { conversationUrl: opts.conversationUrl } });
  const fresh = await client.articleTask.findUniqueOrThrow({ where: { id: task.id } });
  const res = await jobs.createChatGPTRequest({ task: fresh, stageKey: 'TITLES', attempt: 1, operationId: `${task.id}:TITLES:a1`, prompt, newChat: opts.newChat ?? !opts.conversationUrl, timeoutSec: 120, attachments: opts.attachments, expectImages: opts.expectImages, expectGallery: opts.expectGallery, webSearch: opts.webSearch });
  return { taskId: task.id, ...res };
}

async function responseDone(responseId: string, timeoutMs = 60_000) {
  return waitFor(
    async () => {
      await browser!.tick().catch(() => {});
      const r = await client.chatGPTResponse.findUniqueOrThrow({ where: { id: responseId } });
      return r.status !== 'PENDING' ? r : null;
    },
    timeoutMs,
    'ChatGPT response',
    1000,
  );
}

async function jobOf(responseId: string) {
  return client.queueJob.findFirstOrThrow({ where: { relatedId: responseId } });
}

async function waitJob(responseId: string, predicate: (job: Awaited<ReturnType<typeof jobOf>>) => boolean, timeoutMs = 60_000, label = 'job state') {
  return waitFor(
    async () => {
      await browser!.tick().catch(() => {});
      const job = await jobOf(responseId);
      return predicate(job) ? job : null;
    },
    timeoutMs,
    label,
    700,
  );
}

function chatPage() {
  return browser!.context.pages().find((p) => p.url().startsWith('https://chatgpt.com/'));
}

async function fakeStats() {
  const page = browser!.context.pages().find((p) => p.url().startsWith('https://chatgpt.com/'));
  return page!.evaluate(() => (window as unknown as { __fakeStats: () => { sends: number; lastPrompt: string | null; lastFiles: string | null } }).__fakeStats());
}

beforeAll(async () => {
  configureTestBrowser();
  ({ client } = await setupTestDb());
  const { seedAll } = await import('@/lib/seed');
  await seedAll(client);
  const { updateSettings } = await import('@/lib/settings');
  await updateSettings({ advanced: { humanCheckPauseMinutes: 0.1, extensionBusyPollSec: 1, composerReadyTimeoutSec: 8 }, browser: { chatgptTabs: 2 }, workflow: { taskConcurrency: 2 } });
  jobs = await import('@/lib/chatgpt/jobs');
  const keys = await import('@/lib/agent/keys');
  key = (await keys.createConnectionKey()).key;
  server = await startAgentServer();
  siteId = (await createWebsite(client)).id;
});

afterEach(async () => {
  await browser?.close();
  browser = null;
  await client.queueJob.updateMany({ where: { status: { in: ['WAITING', 'ACTIVE'] } }, data: { status: 'CANCELLED' } });
  await client.setting.deleteMany({ where: { key: 'chatgpt.rate' } });
});

afterAll(async () => {
  await server.close();
});

describe('Chrome extension against a fake ChatGPT page', () => {
  it('handshake + claim + progress + complete: one stored prompt → one saved answer', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Generate several credible titles for "Tom Kaulitz Heidi Klum".\nRecommended Title: <best>');
    const done = await responseDone(req.responseId);
    expect(done.status).toBe('COMPLETED');
    expect(done.resultText).toContain('## Answer heading');
    expect(done.resultText).toContain('| Full Name | Example Person |');
    expect(done.resultText).toContain('**bold**');
    expect(done.resultText).toContain('[link](https://example.org/page)');
    expect(done.conversationUrl).toMatch(/^https:\/\/chatgpt\.com\/c\/[0-9a-f-]{36}$/);
    expect(done.recovered).toBe(false);
    const stats = await fakeStats();
    expect(stats.sends).toBe(1);
    expect(stats.lastPrompt?.replace(/\s+/g, ' ').trim()).toBe('Generate several credible titles for "Tom Kaulitz Heidi Klum". Recommended Title: <best>');
    const ext = await client.workerStatus.findFirst({ where: { kind: 'EXTENSION' } });
    expect(ext?.version).toBe('3.5.13');
    const actions = new Set(server.requests.map((r) => r.action));
    for (const a of ['hello', 'claim', 'progress', 'complete']) expect(actions.has(a)).toBe(true);
  });
  // Owner request (desktop app): no “port 3000 is already in use”. The dashboard may start on another port from 3000 to
  // 3010; the extension finds it there by itself and keeps the address.
  it('owner request: the dashboard moved to another local port: the extension finds it, keeps it, and the job completes', async () => {
    const free = async (port: number) =>
      new Promise<boolean>((resolve) => {
        const probe = net.createServer().once('error', () => resolve(false));
        probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
      });
    const ports: number[] = [];
    for (let p = 3000; p <= 3010 && ports.length < 2; p++) if (await free(p)) ports.push(p);
    expect(ports).toHaveLength(2);
    const [gone, moved] = ports;
    const elsewhere = await startAgentServer(moved);
    try {
      fake = { variant: 'standard', mode: 'normal' };
      // The saved address answers nothing (the dashboard was started on another port).
      browser = await launchWithExtension({ serverOrigin: `http://127.0.0.1:${gone}`, key, config: () => fake });
      const req = await request('Prompt after the dashboard moved to another port');
      const done = await responseDone(req.responseId, 90_000);
      expect(done.status).toBe('COMPLETED');
      expect(elsewhere.requests.some((r) => r.action === 'claim')).toBe(true);
      const saved = await browser.sw.evaluate(() => chrome.storage.local.get('serverOrigin'));
      expect(saved.serverOrigin).toBe(`http://127.0.0.1:${moved}`);
    } finally {
      await elsewhere.close();
    }
  });

  it('works with an alternate DOM (no data-testids, textarea composer, article turns)', async () => {
    fake = { variant: 'alternate', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Alternate DOM prompt');
    const done = await responseDone(req.responseId);
    expect(done.status).toBe('COMPLETED');
    expect(done.resultText).toContain('## Answer heading');
    expect(done.resultText).toContain('| Profession | Writer |');
  });

  it('waits for a late answer and handles "Continue generating" for a multipart answer', async () => {
    fake = { variant: 'standard', mode: 'late' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const late = await request('Late answer prompt');
    const lateDone = await responseDone(late.responseId, 90_000);
    expect(lateDone.status).toBe('COMPLETED');
    expect(lateDone.resultText).toContain('final paragraph');
    await browser.close();
    fake = { variant: 'standard', mode: 'multipart' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const multi = await request('Multipart prompt');
    const multiDone = await responseDone(multi.responseId, 90_000);
    expect(multiDone.status).toBe('COMPLETED');
    expect(multiDone.resultText).toContain('## Answer heading');
    expect(multiDone.resultText).toContain('A **bold** final paragraph');
  });

  it('returns only the final answer when a tool/planning preamble precedes it', async () => {
    fake = { variant: 'standard', mode: 'tool-preamble' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Research prompt with tools');
    const done = await responseDone(req.responseId);
    expect(done.status).toBe('COMPLETED');
    expect(done.resultText).not.toContain('Searching the web');
    expect(done.resultText).not.toContain('Planning:');
    expect(done.resultText!.startsWith('## Answer heading')).toBe(true);
  });

  it('types a 20,000-character multi-line prompt as text (no "Pasted text" file) and verifies it', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const prompt = Array.from({ length: 250 }, (_, i) => `Paragraph ${i + 1}: ${'research detail '.repeat(4).trim()} — keep facts.`).join('\n');
    expect(prompt.length).toBeGreaterThan(19_000);
    const req = await request(prompt);
    const done = await responseDone(req.responseId, 90_000);
    expect(done.status).toBe('COMPLETED');
    const stats = await fakeStats();
    expect(stats.sends).toBe(1);
    expect(stats.lastPrompt!.replace(/\s+/g, ' ').trim()).toBe(prompt.replace(/\s+/g, ' ').trim());
  });

  it('a composer that rewrites markdown links: the stop says where the text differed; the same prompt with link marks is sent', async () => {
    fake = { variant: 'standard', mode: 'normal', markdownLinks: true };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    // As the old SEO-correction prompt carried the article: markdown links (owner report).
    const withLinks = 'Revise the article below.\n\nArticle:\n\nDaphne Govers spielte für [**NOS**](https://nos.nl/artikel/1) und Ajax.';
    const bad = await request(withLinks);
    const job = await waitJob(bad.responseId, (j) => Boolean(j.error && /Could not place the complete prompt/.test(j.error)), 90_000, 'composer mismatch');
    expect(job.error).toMatch(/the composer showed \d+ of \d+ characters; first difference at character \d+: expected ".*\[\*\*NOS/);
    expect((await fakeStats()).sends).toBe(0); // never sent half a prompt
    // The new form (links as marks) is typed exactly and sent.
    const good = await request('Revise the article below.\n\nArticle:\n\nDaphne Govers spielte für {L1}NOS{/L1} und {b}Ajax{/b}.');
    expect((await responseDone(good.responseId, 90_000)).status).toBe('COMPLETED');
    expect((await fakeStats()).lastPrompt).toContain('{L1}NOS{/L1}');
  });

  it('a composer that puts a space after “](”: the prompt still counts as placed and is sent once (owner report)', async () => {
    fake = { variant: 'standard', mode: 'normal', linkParenSpace: true };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const prompt = 'Review the article below.\n\nArticle:\n\nSee [About the Crew](https://beaconsoft.net/about-the-crew/) and [the official website](https://dit-inc.us/freegate.html).';
    const req = await request(prompt);
    const done = await responseDone(req.responseId, 90_000);
    expect(done.status).toBe('COMPLETED');
    const stats = await fakeStats();
    expect(stats.sends).toBe(1);
    expect(stats.lastPrompt).toContain('[About the Crew]( https://beaconsoft.net/about-the-crew/)');
  });

  it('runs two jobs at once in two tabs', async () => {
    // Slow answers so both tabs are busy at the same time.
    fake = { variant: 'standard', mode: 'normal', chunkMs: 700, chunkSize: 8 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const a = await request('First parallel prompt');
    const b = await request('Second parallel prompt');
    const both = await waitFor(
      async () => {
        await browser!.tick().catch(() => {});
        const active = await client.queueJob.findMany({ where: { relatedId: { in: [a.responseId, b.responseId] }, status: 'ACTIVE' } });
        return active.length === 2 ? active : null;
      },
      90_000,
      'two jobs active at once',
      500,
    );
    expect(new Set(both.map((j) => j.claimedByTab)).size).toBe(2);
    const [ra, rb] = await Promise.all([responseDone(a.responseId, 120_000), responseDone(b.responseId, 120_000)]);
    expect(ra.status).toBe('COMPLETED');
    expect(rb.status).toBe('COMPLETED');
    const [ja, jb] = [await jobOf(a.responseId), await jobOf(b.responseId)];
    expect(ja.claimedByTab).not.toBe(jb.claimedByTab);
    expect(ra.conversationUrl).not.toBe(rb.conversationUrl);
  });

  it('recovers the answer after the page reloads mid-generation without resending the prompt', async () => {
    fake = { variant: 'standard', mode: 'normal', chunkMs: 400, chunkSize: 15 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Interrupted completion prompt');
    await waitJob(req.responseId, (j) => Boolean(j.progress && JSON.parse(j.progress).sent), 60_000, 'prompt sent');
    await chatPage()!.reload();
    const done = await responseDone(req.responseId, 90_000);
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect(done.resultText).toContain('final paragraph');
    expect((await fakeStats()).sends).toBe(1);
  });

  it('after a reload, waits for a slowly rendered conversation instead of reporting the sent prompt as missing', async () => {
    // Seen on the owner's PC: the real ChatGPT shows the composer before the conversation's turns after a reload.
    fake = { variant: 'standard', mode: 'normal', chunkMs: 400, chunkSize: 15, historyDelayMs: 6000 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Slow history prompt');
    await waitJob(req.responseId, (j) => Boolean(j.progress && JSON.parse(j.progress).sent), 60_000, 'prompt sent');
    await chatPage()!.reload();
    const done = await responseDone(req.responseId, 90_000);
    expect(done.error).toBeNull();
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect(done.resultText).toContain('final paragraph');
    expect((await fakeStats()).sends).toBe(1);
  });

  it('nested turn markup: a long prompt shown shortened is still recognised after a reload (sent once)', async () => {
    fake = { variant: 'standard', mode: 'normal', chunkMs: 400, chunkSize: 15, historyDelayMs: 2000, turnMarkup: 'article', userDisplay: 'short' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const prompt = ['Generate several credible blog titles for: "Gloria Krass" (reader-focused).', '', ...Array.from({ length: 30 }, (_, i) => `Rule ${i + 1}: keep every title natural and specific.`)].join('\n');
    const req = await request(prompt);
    await waitJob(req.responseId, (j) => Boolean(j.progress && JSON.parse(j.progress).sent), 60_000, 'prompt sent');
    await chatPage()!.reload();
    const done = await responseDone(req.responseId, 90_000);
    expect(done.error).toBeNull();
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect((await fakeStats()).sends).toBe(1);
  });

  it('nested turn markup: a follow-up prompt in the same conversation gets its own answer, not the previous one', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'article', answers: ['First answer: alpha.', 'Second answer: beta.'] };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const first = await request('First prompt with nested turns');
    const one = await responseDone(first.responseId, 60_000);
    expect(one.resultText).toContain('alpha');
    const second = await request('Second prompt with nested turns', { conversationUrl: one.conversationUrl, newChat: false });
    const two = await responseDone(second.responseId, 60_000);
    expect(two.status).toBe('COMPLETED');
    expect(two.resultText).toContain('beta');
    expect(two.resultText).not.toContain('alpha');
    expect(two.conversationUrl).toBe(one.conversationUrl);
  });

  it('Chat/Work layout (no data-message-author-role): one prompt → one complete answer', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Prompt on the new layout');
    const done = await responseDone(req.responseId, 60_000);
    expect(done.error).toBeNull();
    expect(done.status).toBe('COMPLETED');
    expect(done.resultText).toContain('## Answer heading');
    expect(done.resultText).toContain('| Full Name | Example Person |');
    expect(done.resultText).toContain('final paragraph');
    expect(done.resultText).not.toContain('⧉');
    expect((await fakeStats()).sends).toBe(1);
  });

  it('Chat/Work layout: after a reload the sent prompt is found and its answer recovered (sent once)', async () => {
    fake = { variant: 'standard', mode: 'normal', chunkMs: 400, chunkSize: 15, historyDelayMs: 2000, turnMarkup: 'units' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Reloaded prompt on the new layout');
    await waitJob(req.responseId, (j) => Boolean(j.progress && JSON.parse(j.progress).sent), 60_000, 'prompt sent');
    await chatPage()!.reload();
    const done = await responseDone(req.responseId, 90_000);
    expect(done.error).toBeNull();
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect(done.resultText).toContain('final paragraph');
    expect((await fakeStats()).sends).toBe(1);
  });

  it('Chat/Work layout: a follow-up prompt in the same conversation gets its own answer', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', answers: ['First answer: alpha.', 'Second answer: beta.'] };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const first = await request('First prompt on the new layout');
    const one = await responseDone(first.responseId, 60_000);
    expect(one.resultText).toContain('alpha');
    const second = await request('Second prompt on the new layout', { conversationUrl: one.conversationUrl, newChat: false });
    const two = await responseDone(second.responseId, 60_000);
    expect(two.resultText).toContain('beta');
    expect(two.resultText).not.toContain('alpha');
  });

  it('Chat/Work layout: line breaks the page shows inside a paragraph are kept (FAQ pairs parse)', async () => {
    // The owner's FAQ answer: QUESTION/ANSWER lines in one paragraph, broken by CSS-kept newlines rather than <br>.
    const pairs = Array.from({ length: 5 }, (_, i) => `QUESTION: Frage ${i + 1} zu Gloria Krass?\nANSWER: Antwort ${i + 1} in einem Satz.`);
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', softBreaks: true, answers: [pairs.join('\n\n')] };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('FAQ prompt on the new layout');
    const done = await responseDone(req.responseId, 60_000);
    expect(done.status).toBe('COMPLETED');
    expect(done.resultText).toContain('QUESTION: Frage 1 zu Gloria Krass?\nANSWER: Antwort 1 in einem Satz.');
    const { parseFaqs } = await import('@/modules/celebrity-writer/parsers');
    expect(parseFaqs(done.resultText!)).toHaveLength(5);
  });

  it('long conversation with only the last turns in the page: each follow-up finds its own prompt and answer', async () => {
    // The owner's live run: after the long article stages, QUICK_BIO waited 600 s although ChatGPT had answered.
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', virtualize: 2, answers: ['First answer: alpha.', 'Second answer: beta.', 'Third answer: gamma.'] };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const first = await request('First prompt in a long conversation');
    const one = await responseDone(first.responseId, 60_000);
    expect(one.resultText).toContain('alpha');
    const second = await request('Second prompt in a long conversation', { conversationUrl: one.conversationUrl, newChat: false });
    const two = await responseDone(second.responseId, 60_000);
    expect(two.status).toBe('COMPLETED');
    expect(two.resultText).toContain('beta');
    const third = await request('Third prompt in a long conversation', { conversationUrl: one.conversationUrl, newChat: false });
    const three = await responseDone(third.responseId, 60_000);
    expect(three.resultText).toContain('gamma');
    expect(three.recovered).toBe(false);
    expect((await fakeStats()).sends).toBe(3);
  });

  it('image search (celebrity photos, as in the owner’s earlier tool): opens the gallery, saves its pictures, reports other hosts as links', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 4, galleryLinks: ['https://news.example/photo-1.jpg'] };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Search the web for real photos of Gloria Krass and show them as an image gallery.', { expectGallery: true });
    const done = await responseDone(req.responseId, 90_000);
    expect(done.status).toBe('COMPLETED');
    expect(done.resultText).toContain('Here are recent photos.');
    const assets = await client.mediaAsset.findMany({ where: { responseId: req.responseId } });
    // The viewer's four large pictures (1024×576) were saved, plus the small thumbnails (filtered later by the app).
    expect(assets.filter((a) => (a.width ?? 0) >= 1000)).toHaveLength(4);
    expect(assets.every((a) => a.role === 'GALLERY' && a.origin === 'CHATGPT')).toBe(true);
    expect(JSON.parse(done.imageLinks!)).toEqual([expect.objectContaining({ url: 'https://news.example/photo-1.jpg' })]);
    expect(await chatPage()!.evaluate(() => (window as unknown as { __galleryOpened?: number }).__galleryOpened)).toBe(1);
    expect((await fakeStats()).sends).toBe(1);
  });

  // Owner request: after a publish, request indexing as the owner does it (URL Inspection → REQUEST INDEXING), not by
  // resubmitting the sitemap. Google has no API for that button, so Automation Chrome clicks it.
  async function publishedForIndexing(keyword: string) {
    const wf = (await client.workflow.findFirst({ where: { websiteId: siteId } })) ?? (await client.workflow.create({ data: { websiteId: siteId, name: 'Indexing workflow', requestIndexing: true } }));
    const url = `https://easyvibs.example/${keyword.toLowerCase().replace(/\W+/g, '-')}/`;
    const kw = await client.workflowKeyword.create({ data: { workflowId: wf.id, keyword, normalizedKeyword: keyword.toLowerCase(), position: 1, status: 'PUBLISHED', publishedUrl: url, publishedAt: new Date() } });
    const { queueIndexingRequest } = await import('@/lib/gsc/request-indexing');
    const { job } = await queueIndexingRequest({ keywordId: kw.id, url, property: 'https://easyvibs.example/', websiteId: siteId });
    return { kw, job, url };
  }

  it('owner request: indexing is requested in Search Console (URL Inspection → REQUEST INDEXING), once, and the tab is closed', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => ({ mode: 'ok' }) });
    const { kw, job, url } = await publishedForIndexing('Anabella Raye Sherman');
    const done = await waitFor(async () => {
      await browser!.tick().catch(() => {});
      const j = await client.queueJob.findUniqueOrThrow({ where: { id: job.id } });
      return j.status === 'COMPLETED' ? j : null;
    }, 90_000, 'indexing request', 1000);
    expect(done.status).toBe('COMPLETED');
    const row = await client.workflowKeyword.findUniqueOrThrow({ where: { id: kw.id } });
    expect(row.status).toBe('INDEXING_REQUESTED');
    expect(row.indexingStatus).toMatch(/Indexing requested in Search Console \(URL Inspection → Request indexing\).*Google: “Indexing requested URL was added to a priority crawl queue/);
    expect(browser.searchConsole.clicks()).toBe(1);
    // As in the owner's video: the property's Search Console page, the URL typed into “Inspect any URL in …”, Enter.
    expect(browser.searchConsole.opened()[0]).toBe(`https://search.google.com/search-console?resource_id=${encodeURIComponent('https://easyvibs.example/')}`);
    expect(browser.searchConsole.typed()).toEqual([url]);
    await waitFor(async () => !browser!.context.pages().some((p) => p.url().startsWith('https://search.google.com/')), 10_000, 'Search Console tab closed');

    // Owner request: a screenshot as proof. The extension saved the page as it stood after the click (before it
    // reported, while the request was still open); the worker turns that copy into a PNG with the article.
    const proofJob = await client.queueJob.findFirstOrThrow({ where: { queue: 'control', kind: 'gsc.proof', relatedId: kw.id } });
    const payload = JSON.parse(proofJob.payload);
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { dataPaths } = await import('@/lib/paths');
    const copy = path.join(dataPaths.uploads(), 'gsc-proof', `${job.id}.mhtml`);
    const mhtml = fs.readFileSync(copy, 'latin1').replace(/=\r?\n/g, '');
    expect(mhtml).toMatch(/^From:|MIME-Version:/);
    expect(mhtml).toContain('Indexing requested');
    const { configureTestBrowser } = await import('../helpers/browser');
    configureTestBrowser();
    const { renderGscProof } = await import('@/lib/gsc/proof');
    const rendered = await renderGscProof(payload);
    const asset = await client.mediaAsset.findUniqueOrThrow({ where: { id: String(rendered.mediaAssetId) } });
    expect(asset).toMatchObject({ role: 'INDEXING_PROOF', sourceUrl: url, notes: `gsc-proof:${kw.id}`, width: 1366, height: 900 });
    expect(fs.existsSync(copy)).toBe(false); // the page copy is not kept
    const { workflowView } = await import('@/lib/workflow/service');
    expect((await workflowView(siteId)).keywords.find((k) => k.id === kw.id)?.proofId).toBe(asset.id);
  }, 150_000);

  // Owner report (three proof screenshots of Search Console): the proof showed the URL Inspection page with REQUEST
  // INDEXING, not Google's “Indexing requested”, and icon names (“keyboard_arrow_down”) as text. In a tab in the
  // background the answer is in the page, but its opening animation has not run, so the saved copy did not show it.
  it('owner report: the proof shows Google\'s “Indexing requested” also when its opening animation did not run, without icon names', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => ({ mode: 'ok', dialog: 'opening' }) });
    const { kw, job } = await publishedForIndexing('Jordan Rock Proof');
    await waitFor(async () => {
      await browser!.tick().catch(() => {});
      return (await client.queueJob.findUniqueOrThrow({ where: { id: job.id } })).status === 'COMPLETED';
    }, 90_000, 'indexing request', 1000);
    const proofJob = await client.queueJob.findFirstOrThrow({ where: { queue: 'control', kind: 'gsc.proof', relatedId: kw.id } });
    const { configureTestBrowser } = await import('../helpers/browser');
    configureTestBrowser();
    const { renderGscProof } = await import('@/lib/gsc/proof');
    const rendered = await renderGscProof(JSON.parse(proofJob.payload));
    const asset = await client.mediaAsset.findUniqueOrThrow({ where: { id: String(rendered.mediaAssetId) } });
    // The middle of the screenshot is Google's green answer panel, not the page under it.
    const sharp = (await import('sharp')).default;
    const { dataDir } = await import('@/lib/paths');
    const px = await sharp((await import('node:path')).join(dataDir(), asset.filePath)).extract({ left: 683, top: 450, width: 1, height: 1 }).raw().toBuffer();
    expect([px[0], px[1], px[2]].map((v) => Math.round(v / 16))).toEqual([Math.round(0x0b / 16), Math.round(0x80 / 16), Math.round(0x43 / 16)]);
    // The icons' names are hidden in the copy (their font is not in it).
    expect(rendered.iconsHidden).toBe(2);
  }, 150_000);

  // Owner report (Michael Consuelos): about a minute after it opened, the tab closed with “Google showed a check (I'm
  // not a robot)” although none was on screen, and no screenshot was saved. Google's pages load an invisible reCAPTCHA,
  // and any reCAPTCHA frame on the page counted as a check.
  const indexingOutcome = (id: string) =>
    waitFor(async () => {
      await browser!.tick().catch(() => {});
      const j = await client.queueJob.findUniqueOrThrow({ where: { id } });
      return j.status === 'COMPLETED' || (j.status === 'WAITING' && j.errorCode) ? j : null;
    }, 120_000, 'indexing outcome', 1000);

  it('owner report: Google’s invisible reCAPTCHA is not a check: indexing is requested and its screenshot saved', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => ({ mode: 'ok', recaptcha: 'invisible' }) });
    const { kw, job } = await publishedForIndexing('Invisible Check Person');
    const done = await indexingOutcome(job.id);
    expect(done.errorCode).toBeNull();
    expect(done.status).toBe('COMPLETED');
    expect((await client.workflowKeyword.findUniqueOrThrow({ where: { id: kw.id } })).status).toBe('INDEXING_REQUESTED');
    expect(await client.queueJob.count({ where: { queue: 'control', kind: 'gsc.proof', relatedId: kw.id } })).toBe(1);
  }, 200_000);

  it('owner report: a check Google really shows waits for the owner (tab in front); completed, the request goes on; else HUMAN_CHECK after the pause', async () => {
    let sc: { mode: 'ok'; recaptcha: 'challenge'; challengeMs?: number } = { mode: 'ok', recaptcha: 'challenge', challengeMs: 3000 };
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => sc });
    // The owner completes the check after 3 s: the live test goes on and Google's answer is saved, with the screenshot.
    const solved = await publishedForIndexing('Checked Person');
    const done = await indexingOutcome(solved.job.id);
    expect(done.errorCode).toBeNull();
    expect((await client.workflowKeyword.findUniqueOrThrow({ where: { id: solved.kw.id } })).status).toBe('INDEXING_REQUESTED');
    expect(await client.queueJob.count({ where: { queue: 'control', kind: 'gsc.proof', relatedId: solved.kw.id } })).toBe(1);
    // Never completed: reported only after the human-check pause (0.1 min in these tests), and the keyword says so.
    sc = { mode: 'ok', recaptcha: 'challenge' };
    const open = await publishedForIndexing('Unchecked Person');
    const check = await indexingOutcome(open.job.id);
    expect(check.errorCode).toBe('HUMAN_CHECK');
    expect(check.error).toMatch(/not completed within 6 s/);
    expect((await client.workflowKeyword.findUniqueOrThrow({ where: { id: open.kw.id } })).indexingStatus).toMatch(/Google showed a check/);
  }, 240_000);

  // Owner report: indexing worked only after the owner opened Automation Chrome. With its windows closed, Chrome can keep
  // running in the background (Windows: “Continue running background apps”), and a tab needs a window to open in.
  it('owner report: Automation Chrome runs with no window open: the extension opens one for the request', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => ({ mode: 'ok' }) });
    // Every window closed; Chrome and the extension keep running.
    await browser.sw.evaluate(async () => {
      const c = (globalThis as unknown as { chrome: { windows: { getAll: () => Promise<{ id: number }[]>; remove: (id: number) => Promise<void> } } }).chrome;
      for (const w of await c.windows.getAll()) await c.windows.remove(w.id);
    });
    const { kw, job } = await publishedForIndexing('No Window Person');
    const done = await indexingOutcome(job.id);
    expect(done.status).toBe('COMPLETED');
    expect((await client.workflowKeyword.findUniqueOrThrow({ where: { id: kw.id } })).status).toBe('INDEXING_REQUESTED');
    // Its Search Console tab is closed again (the window then holds the extension's ChatGPT tab, as usual).
    await waitFor(async () => !browser!.context.pages().some((p) => p.url().startsWith('https://search.google.com/')), 15_000, 'Search Console tab closed', 500);
  }, 200_000);

  it("owner request: while the desktop app's own ChatGPT tab is connected, Automation Chrome opens no ChatGPT tab and takes no prompt; Search Console still runs", async () => {
    fake = { variant: 'standard', mode: 'normal' };
    // The desktop app's agent said hello (kept fresh for the test).
    await client.workerStatus.upsert({ where: { id: 'extension:desktop-app' }, create: { id: 'extension:desktop-app', kind: 'EXTENSION', version: '3.5.13', status: 'CONNECTED', lastSeenAt: new Date(Date.now() + 10 * 60_000) }, update: { status: 'CONNECTED', lastSeenAt: new Date(Date.now() + 10 * 60_000) } });
    try {
      const req = await request('A prompt for the desktop app');
      const seen = server.requests.length;
      browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => ({ mode: 'ok' }) });
      const { kw, job } = await publishedForIndexing('Desktop App Person');
      const done = await indexingOutcome(job.id);
      expect(done.status).toBe('COMPLETED');
      expect((await client.workflowKeyword.findUniqueOrThrow({ where: { id: kw.id } })).status).toBe('INDEXING_REQUESTED');
      for (let i = 0; i < 3; i++) await browser.tick().catch(() => {});
      expect(browser.context.pages().some((p) => p.url().startsWith('https://chatgpt.com/'))).toBe(false);
      expect((await jobOf(req.responseId)).status).toBe('WAITING');
      expect(server.requests.slice(seen).some((r) => r.action === 'claim')).toBe(false);
      const state = (await browser.sw.evaluate(() => (globalThis as unknown as { basState: () => { serverCfg: { chatgptInApp: boolean } } }).basState())) as { serverCfg: { chatgptInApp: boolean } };
      expect(state.serverCfg.chatgptInApp).toBe(true);
    } finally {
      await client.workerStatus.delete({ where: { id: 'extension:desktop-app' } });
    }
  }, 200_000);

  it('owner report (404): without the “Inspect any URL” box, Google’s own inspection link (URL Inspection API) is opened instead', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => ({ mode: 'ok', searchBox: false }) });
    const { kw, job, url } = await publishedForIndexing('Box Missing Person');
    const { fakeInspectionLink } = await import('../fixtures/fake-search-console');
    const link = fakeInspectionLink('https://easyvibs.example/', url);
    await client.queueJob.update({ where: { id: job.id }, data: { payload: JSON.stringify({ ...JSON.parse(job.payload), inspectLink: link }) } });
    await waitFor(async () => {
      await browser!.tick().catch(() => {});
      return (await client.queueJob.findUniqueOrThrow({ where: { id: job.id } })).status === 'COMPLETED';
    }, 150_000, 'indexing request through the inspection link', 1000);
    expect(browser.searchConsole.opened()).toEqual([`https://search.google.com/search-console?resource_id=${encodeURIComponent('https://easyvibs.example/')}`, link]);
    expect(browser.searchConsole.typed()).toEqual([]);
    expect(browser.searchConsole.clicks()).toBe(1);
    expect((await client.workflowKeyword.findUniqueOrThrow({ where: { id: kw.id } })).status).toBe('INDEXING_REQUESTED');
  }, 200_000);

  // Owner request: when the request goes wrong on the Search Console page, a copy of the page's structure (no page
  // text) is saved for the developer. Here the “Inspect any URL” box is missing and there is no inspection link.
  it('a Search Console page that does not take the request: a copy of its structure is saved, without the page text', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => ({ mode: 'ok', searchBox: false }) });
    const { listPageCopies, readPageCopy } = await import('@/lib/page-copies');
    const before = listPageCopies().filter((c) => c.kind === 'search-console').length;
    const { job } = await publishedForIndexing('Copy Of Console Person');
    const copy = await waitFor(async () => {
      await browser!.tick().catch(() => {});
      const all = listPageCopies().filter((c) => c.kind === 'search-console');
      return all.length > before ? all[0] : null;
    }, 150_000, 'the Search Console structure copy', 1000);
    const text = readPageCopy(copy.name)!.toString('utf8');
    expect(JSON.parse(text)).toMatchObject({ kind: 'search-console', outcome: 'ERROR', page: '/search-console', searchBox: null, requestButton: null });
    expect(JSON.parse(text).message).toMatch(/“Inspect any URL” box was not found/);
    expect(text).not.toContain('Copy Of Console Person');
    expect(text).not.toContain('copy-of-console-person');
    expect((await client.queueJob.findUniqueOrThrow({ where: { id: job.id } })).status).not.toBe('COMPLETED');
    const logged = await client.log.findFirst({ where: { message: { contains: copy.name } } });
    expect(logged?.message).toContain('Logs / Diagnostics → Page structure copies');
  }, 200_000);

  it('owner request: Search Console’s daily limit and a signed-out Google account are reported and asked again later', async () => {
    let mode: 'quota' | 'signed-out' | 'signed-out-about' = 'quota';
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake, searchConsole: () => ({ mode }) });
    const wait = (id: string, code: string) => waitFor(async () => {
      await browser!.tick().catch(() => {});
      const j = await client.queueJob.findUniqueOrThrow({ where: { id } });
      return j.errorCode === code && j.status === 'WAITING' ? j : null;
    }, 90_000, code, 1000);
    const quota = await publishedForIndexing('Quota Person');
    const q = await wait(quota.job.id, 'QUOTA');
    expect(q.runAt.getTime()).toBeGreaterThan(Date.now() + 19 * 3600_000);
    expect((await client.workflowKeyword.findUniqueOrThrow({ where: { id: quota.kw.id } })).indexingStatus).toMatch(/daily limit for indexing requests was reached.*Quota exceeded/);
    mode = 'signed-out';
    const out = await publishedForIndexing('Signed Out Person');
    const o = await wait(out.job.id, 'NOT_SIGNED_IN');
    expect(o.runAt.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect((await client.workflowKeyword.findUniqueOrThrow({ where: { id: out.kw.id } })).indexingStatus).toMatch(/Sign in to Google \(Search Console\) in Automation Chrome/);
    // Signed out, Search Console may show its start page instead of the sign-in page.
    mode = 'signed-out-about';
    const about = await publishedForIndexing('Start Page Person');
    await wait(about.job.id, 'NOT_SIGNED_IN');
    expect(browser.searchConsole.clicks()).toBe(1);
  }, 240_000);

  // Owner report 2026-12-19: every TITLES answer failed (“no parseable Recommended Title: line”); the log said “ChatGPT
  // answer saved (68 chars)” while the page showed a corrected first sentence with a source pill, 9 titles and the
  // “Recommended Title:” line. The answer is read whole however the page wraps the source.
  const TITLES_ANSWER = [
    '**Correction:** Dorothy Sueko Saika was Pat Morita’s mother, not Tony Cox’s wife. Her obituary, published in The Sacramento Bee in September 2009, confirms this relationship.',
    '',
    ...[
      'Who Was Dorothy Sueko Saika? Meet Pat Morita’s Mother',
      'Dorothy Sueko Saika: Her Life, Family, and Legacy',
      'Dorothy Sueko Saika: The Mother of The Karate Kid Star Pat Morita',
      'Dorothy Sueko Saika: Exploring Pat Morita’s Family Roots',
      'Dorothy Sueko Saika: Biography, Children, and Family History',
      'Dorothy Sueko Saika: Remembering the Life of Pat Morita’s Mother',
      'Dorothy Sueko Saika: What We Know About Her Life and Family',
      'Dorothy Sueko Saika: A Look at Her Life and Japanese American Heritage',
      'Dorothy Sueko Saika: From Her California Roots to Her Family Legacy',
    ].map((t, i) => `${i + 1}. ${t}`),
    '',
    'Recommended Title: Who Was Dorothy Sueko Saika? Meet Pat Morita’s Mother',
  ].join('\n');
  for (const [citedAnswer, turnMarkup] of [
    ['trailing-block', 'standard'],
    ['split-assistant', 'standard'],
    ['pill-markdown', 'units'],
  ] as const) {
    it(`owner report: a titles answer with a source pill is read whole (${citedAnswer})`, async () => {
      fake = { variant: 'standard', mode: 'normal', ...(turnMarkup === 'units' ? { turnMarkup } : {}), citedAnswer, answers: [TITLES_ANSWER] };
      browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
      const req = await request('Write 9 SEO titles for Dorothy Sueko Saika. End with: Recommended Title: <best title>');
      const done = await responseDone(req.responseId, 60_000);
      expect(done.error).toBeNull();
      expect(done.status).toBe('COMPLETED');
      expect(done.resultText!.length).toBeGreaterThan(500);
      expect(done.resultText).toContain('9. Dorothy Sueko Saika: From Her California Roots to Her Family Legacy');
      expect(done.resultText).not.toContain('legacy.com');
      const { parseTitles } = await import('@/modules/celebrity-writer/parsers');
      const parsed = parseTitles(done.resultText!);
      expect(parsed.recommended).toBe('Who Was Dorothy Sueko Saika? Meet Pat Morita’s Mother');
      expect(parsed.options).toHaveLength(9);
      expect((await fakeStats()).sends).toBe(1);
    });
  }

  // Owner report (2026-12-22): “The fact check had no report (the JSON block at the end)” on many Safe Bio articles.
  // ChatGPT draws a code block with a header (“json”, “Copy code”); scripts up to 3.5.11 read it as “jsonCopy code{…”.
  for (const turnMarkup of ['standard', 'units'] as const) {
    it(`owner report: a JSON code block is read as clean JSON, without ChatGPT's “json / Copy code” header (${turnMarkup})`, async () => {
      const report = '{"removed": ["She was born on 12 June 1987."], "corrected": [], "unresolved": [{"sentence": "She has two sisters.", "problem": "unsupported", "type": "family"}]}';
      const answer = `SEO Title: Lyssa Chapman: Growing Up on Reality TV\nMeta Description: Lyssa Chapman grew up on Dog the Bounty Hunter.\nURL Slug: lyssa-chapman\n\n## Life on the Show\n\nShe appeared on the A&E series Dog the Bounty Hunter.\n\n\`\`\`json\n${report}\n\`\`\``;
      fake = { variant: 'standard', mode: 'normal', ...(turnMarkup === 'units' ? { turnMarkup } : {}), answers: [answer] };
      browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
      const req = await request('Fact-check the article below. Then, at the very end, ONE json code block with the report.');
      const done = await responseDone(req.responseId, 60_000);
      expect(done.error).toBeNull();
      expect(done.status).toBe('COMPLETED');
      expect(done.resultText).toContain(`\`\`\`json\n${report}\n\`\`\``);
      expect(done.resultText).not.toMatch(/Copy code/);
      const { splitFactCheck } = await import('@/modules/safe-bio-writer/parsers');
      const { article, report: parsed } = splitFactCheck(done.resultText!);
      expect(parsed).toEqual({ removed: ['She was born on 12 June 1987.'], corrected: [], unresolved: [{ sentence: 'She has two sisters.', problem: 'unsupported', type: 'family' }] });
      expect(article).toContain('She appeared on the A&E series Dog the Bounty Hunter.');
      expect(article).not.toContain('```');
    });
  }

  it('owner report: an answer in a writing block is saved without its “Writing” label', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', writingBlock: true, answers: ['Lola Simone Rock is the eldest daughter of Chris Rock.\n\n## Who Is Lola Simone Rock?\n\nShe was born in 2002.'] };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Edit the previous long article into a finished article');
    const done = await responseDone(req.responseId, 60_000);
    expect(done.status).toBe('COMPLETED');
    expect(done.resultText!.startsWith('Lola Simone Rock is the eldest daughter')).toBe(true);
    expect(done.resultText).not.toMatch(/^Writing$/m);
    expect(done.resultText).toContain('## Who Is Lola Simone Rock?');
  });

  it('owner report: 3 thumbnails with “+10”: every picture of the viewer is saved (the viewer keeps the others hidden in the page)', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 10, galleryShown: 3, galleryViewer: 'strip' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Search the web for real photos of Lola Simone Rock and show them as an image gallery.', { expectGallery: true });
    const done = await responseDone(req.responseId, 150_000);
    expect(done.status).toBe('COMPLETED');
    const assets = await client.mediaAsset.findMany({ where: { responseId: req.responseId } });
    // Ten different large pictures (1024×576), one per viewer step.
    const large = assets.filter((a) => (a.width ?? 0) >= 1000);
    expect(large).toHaveLength(10);
    expect(new Set(large.map((a) => a.sha256)).size).toBe(10);
    expect((await fakeStats()).sends).toBe(1);
  }, 200_000);

  it('owner report: gallery pictures the page cannot show (broken-picture icons) are reported as links for the app to download', async () => {
    const broken = [1, 2, 3, 4].map((n) => `https://broken.example/andre-rock-${n}.jpg`);
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryBroken: broken };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Search the web for real photos of Andre Rock and show them as an image gallery.', { expectGallery: true });
    const done = await responseDone(req.responseId, 150_000);
    expect(done.status).toBe('COMPLETED');
    expect(JSON.parse(done.imageLinks ?? '[]').map((l: { url: string }) => l.url)).toEqual(broken);
    expect((await fakeStats()).sends).toBe(1);
  }, 200_000);

  // Owner report (ChatGPT showed about 6 photos, the article got 2): a viewer that slides its pictures side by side
  // showed the first one at every step, and a viewer without “Next” gave one picture; the other photos were only the
  // small thumbnails, which the app leaves out.
  it.each([
    ['carousel', 6],
    ['fade', 4],
    ['lightbox', 5],
  ] as const)('owner report: a %s viewer: the large picture of every gallery photo is saved', async (viewer, count) => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: count, galleryViewer: viewer };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request(`Search the web for real photos of Mira ${viewer} and show them as an image gallery.`, { expectGallery: true });
    const done = await responseDone(req.responseId, 150_000);
    expect(done.status).toBe('COMPLETED');
    const large = (await client.mediaAsset.findMany({ where: { responseId: req.responseId } })).filter((a) => (a.width ?? 0) >= 1000);
    expect(large).toHaveLength(count);
    expect(new Set(large.map((a) => a.sha256)).size).toBe(count);
    // The task log says what the extension saw, for the next owner report.
    const saved = await client.log.findFirst({ where: { taskId: req.taskId, message: { contains: 'Gallery:' } }, orderBy: { createdAt: 'desc' } });
    expect(saved?.message).toContain(`${count} picture(s) in the gallery (0 not shown by the page), ${count} opened large`);
    expect((await fakeStats()).sends).toBe(1);
  }, 200_000);

  // Owner report (screenshot: 3 tiles, the third with a stacked-pictures icon and “5”, “Five archival photographs”;
  // the photo check then got 3): the two other photos are only in the viewer, whose Next has no name, or which steps
  // with the arrow keys, or shows a row of small pictures.
  it.each(['arrows', 'keys', 'filmstrip'] as const)('owner report: 3 tiles with “5” on the last, a viewer with %s: all 5 photos are saved', async (viewer) => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 5, galleryShown: 3, galleryBadge: true, galleryViewer: viewer };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request(`Search the web for real photos of John William McDonald ${viewer} and show them as an image gallery.`, { expectGallery: true });
    const done = await responseDone(req.responseId, 150_000);
    expect(done.status).toBe('COMPLETED');
    const large = (await client.mediaAsset.findMany({ where: { responseId: req.responseId } })).filter((a) => (a.width ?? 0) >= 1000);
    expect(large).toHaveLength(5);
    expect(new Set(large.map((a) => a.sha256)).size).toBe(5);
    const saved = await client.log.findFirst({ where: { taskId: req.taskId, message: { contains: 'Gallery:' } }, orderBy: { createdAt: 'desc' } });
    expect(saved?.message).toContain('3 picture(s) in the gallery (0 not shown by the page), 5 opened large');
    expect(saved?.message).toContain('the gallery says 5');
    expect((await fakeStats()).sends).toBe(1);
  }, 200_000);

  // Owner report with a screen recording (Sira Martínez: 3 tiles with “10”; the photo check got 3): ChatGPT's viewer is
  // a full-screen overlay with unnamed arrows at its edges, “1 of 10” at the bottom, and a moment of loading per picture.
  it('owner report: the viewer from the owner\'s recording (overlay, “1 of 10”, loading pictures): all 10 photos are saved', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 10, galleryShown: 3, galleryBadge: true, galleryViewer: 'overlay' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Search the web for real photos of Sira Martínez Cullell and show them as an image gallery.', { expectGallery: true });
    const done = await responseDone(req.responseId, 180_000);
    expect(done.status).toBe('COMPLETED');
    const large = (await client.mediaAsset.findMany({ where: { responseId: req.responseId } })).filter((a) => (a.width ?? 0) >= 1000);
    expect(large).toHaveLength(10);
    expect(new Set(large.map((a) => a.sha256)).size).toBe(10);
    const saved = await client.log.findFirst({ where: { taskId: req.taskId, message: { contains: 'Gallery:' } }, orderBy: { createdAt: 'desc' } });
    expect(saved?.message).toContain('10 opened large');
    expect(saved?.message).toContain('the gallery says 10');
    expect((await fakeStats()).sends).toBe(1);
  }, 240_000);

  // Owner report (2026-12-05, 23 page structure copies): ChatGPT's gallery as it is now — each tile a button “Open image
  // N” around its picture (sometimes with a second, see-through picture), the count on the last tile, and a viewer with
  // “Next image”, “Close viewer” and “1 of 6” (role="status") whose picture gets its size and loads only on a drawn page.
  it.each([
    ['the first click opens the viewer', 0],
    ['the first click leaves the copy of the picture standing (clicked again)', 1],
  ] as const)('owner report: ChatGPT\'s gallery as it is now (3 tiles with “6”), %s: all 6 photos are saved', async (_case, stuck) => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 6, galleryShown: 3, galleryViewer: 'codex', galleryLayer: true, galleryStuckOpen: stuck };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request(`Search the web for real photos of Buster Codex ${stuck} and show them as an image gallery.`, { expectGallery: true });
    const done = await responseDone(req.responseId, 180_000);
    expect(done.status).toBe('COMPLETED');
    const large = (await client.mediaAsset.findMany({ where: { responseId: req.responseId } })).filter((a) => (a.width ?? 0) >= 1000);
    expect(large).toHaveLength(6);
    expect(new Set(large.map((a) => a.sha256)).size).toBe(6);
    const saved = await client.log.findFirst({ where: { taskId: req.taskId, message: { contains: 'Gallery:' } }, orderBy: { createdAt: 'desc' } });
    expect(saved?.message).toContain('3 picture(s) in the gallery (0 not shown by the page), 6 opened large');
    expect(saved?.message).toContain('the gallery says 6; the viewer counts 6; viewer stepped by: Next');
    if (stuck) expect(saved?.message).toContain('the viewer was clicked a second time');
    else expect(saved?.message).not.toContain('second time');
    // Never the tile's Share or “Add to Favorites”, and the prompt was sent once.
    expect((await fakeStats()).sends).toBe(1);
  }, 240_000);

  // Owner report (2026-12-06, screenshots and a page structure copy): ChatGPT showed the photos of other websites as
  // “Unverified image” with a “Load image” button; a click asks “Load image from evoke.ie?” with the picture's address,
  // and only “Load image” there shows it. The tool saw no gallery (or one picture) and the article got no photo.
  it.each([
    ['all three as “Unverified image”', false],
    ['the first already shown, two as “Unverified image”', true],
  ] as const)('owner report: ChatGPT\'s “Unverified image” pictures (%s): each is loaded as the owner does, and all 3 addresses go to the app', async (_case, first) => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryUnverified: 3, galleryLoadedFirst: first };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request(`Search the web for real photos of Eric Unverified ${first ? 'one' : 'none'} and show them as an image gallery.`, { expectGallery: true });
    const done = await responseDone(req.responseId, 180_000);
    expect(done.status).toBe('COMPLETED');
    const links = (JSON.parse(done.imageLinks ?? '[]') as { url: string }[]).map((l) => l.url);
    expect(links).toHaveLength(3);
    for (const n of [1, 2, 3]) expect(links.some((u) => new RegExp(`^https://news\\.example/uploads/2025/04/photo-\\d+-${n}\\.jpg\\?w=500$`).test(u))).toBe(true);
    const saved = await client.log.findFirst({ where: { taskId: req.taskId, message: { contains: 'Gallery:' } }, orderBy: { createdAt: 'desc' } });
    expect(saved?.message).toContain(`${first ? 2 : 3} “Load image” picture(s) loaded`);
    // The page now shows every picture, and nothing but these placeholders was clicked (the prompt sent once).
    const page = chatPage()!;
    expect(await page.evaluate(() => document.querySelectorAll('.ph-load').length)).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __loadAsked?: number }).__loadAsked)).toBe(first ? 2 : 3);
    expect((await fakeStats()).sends).toBe(1);
  }, 240_000);

  // Owner report (2026-12-07, screenshots): ChatGPT answered the photo search with its photos in one row and a single
  // caption line with the source's chip. The page showed the answer, but no text was read from it: the job waited “for
  // the answer to start” 600 s, four times, and the article stopped at its images. The answer is recognised by its
  // photos (and the text the page shows), the photos are saved, and the prompt is sent once.
  it.each([
    ['with a one-line caption', true],
    ['without a caption', false],
  ] as const)('owner report: photos in one row, %s (2 photos): the answer is recognised and both photos are saved', async (_case, caption) => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 2, galleryRow: true, galleryRowCaption: caption, galleryViewer: 'codex' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const { updateSettings } = await import('@/lib/settings');
    // Short enough that an answer that is not recognised fails this test instead of waiting 600 s.
    await updateSettings({ browser: { generationTimeoutSec: 60 } });
    try {
      const req = await request(`Search the web for real photos of Hazel Rowcaption ${caption ? 'one' : 'none'} and show them as an image gallery.`, { expectGallery: true });
      const done = await responseDone(req.responseId, 150_000);
      expect(done.status).toBe('COMPLETED');
      const large = (await client.mediaAsset.findMany({ where: { responseId: req.responseId } })).filter((a) => (a.width ?? 0) >= 1000);
      expect(large).toHaveLength(2);
      expect(new Set(large.map((a) => a.sha256)).size).toBe(2);
      // The caption as the page shows it; without one, the photos alone were the answer.
      if (caption) expect(done.resultText).toContain('Two distinct archival photographs published as showing the person');
      else expect(done.resultText).not.toContain('Two distinct');
      const saved = await client.log.findFirst({ where: { taskId: req.taskId, message: { contains: 'Gallery:' } }, orderBy: { createdAt: 'desc' } });
      expect(saved?.message).toContain('2 picture(s) in the gallery (0 not shown by the page), 2 opened large');
      expect((await fakeStats()).sends).toBe(1);
    } finally {
      await updateSettings({ browser: { generationTimeoutSec: 600 } });
    }
  }, 200_000);

  // When a photo search's answer is still not recognised in time, the failure says what the page showed as the answer
  // (Logs / Diagnostics → Failing page snapshots) and a copy of that part of the page's structure — no chat text — is
  // saved for the developer.
  it('a photo search with no answer in time: the failure reports the answer area and saves a structure copy without the chat text', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 2, galleryRow: true, galleryViewer: 'codex', answerDelayMs: 300_000 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const { updateSettings } = await import('@/lib/settings');
    const { listPageCopies, readPageCopy } = await import('@/lib/page-copies');
    const before = listPageCopies().length;
    await updateSettings({ browser: { generationTimeoutSec: 60 } });
    try {
      const req = await request('Search the web for real photos of Hazel Nevershown and show them as an image gallery.', { expectGallery: true });
      const failed = await waitJob(req.responseId, (j) => Boolean(j.progress && j.progress.includes('failureSnapshot')), 150_000, 'the failure snapshot');
      const snap = (JSON.parse(failed.progress!) as { failureSnapshot: Record<string, unknown> }).failureSnapshot;
      expect(snap.error).toBe('No complete answer within 60s.');
      expect(String(snap.answerArea)).toMatch(/^answer elements after the prompt: \d+/);
      expect(String(snap.answerArea)).toContain('“Load image” button(s)');
      const copies = listPageCopies();
      expect(copies.length).toBe(before + 1);
      const text = readPageCopy(copies[0].name)!.toString('utf8');
      const copy = JSON.parse(text) as { kind: string; stage: string; extension: string; report: string; answer: { tag: string }[] };
      expect(copy).toMatchObject({ kind: 'chatgpt-gallery', stage: 'waiting for the answer', extension: '3.5.13' });
      expect(copy.report).toBe(snap.answerArea);
      expect(copy.answer.length).toBeGreaterThan(0);
      // Neither the prompt nor any chat text is in it.
      expect(text).not.toContain('Nevershown');
      const log = await client.log.findFirst({ where: { message: { contains: copies[0].name } } });
      expect(log?.message).toContain('Page structure copies');
    } finally {
      await updateSettings({ browser: { generationTimeoutSec: 600 } });
    }
  }, 200_000);

  // Owner request: when fewer photos are taken than the gallery has, a copy of the page's structure — no chat text —
  // is saved for the developer (Logs / Diagnostics → Page structure copies). A viewer that cannot be stepped: 3 of 5.
  it('fewer photos than the gallery says: a copy of the gallery and viewer structure is saved, without the chat text', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 5, galleryShown: 3, galleryBadge: true, galleryViewer: 'lightbox' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const { listPageCopies, readPageCopy } = await import('@/lib/page-copies');
    const before = listPageCopies().length;
    const req = await request('Search the web for real photos of Quentin Structurecopy and show them as an image gallery.', { expectGallery: true });
    const done = await responseDone(req.responseId, 150_000);
    expect(done.status).toBe('COMPLETED');
    const large = (await client.mediaAsset.findMany({ where: { responseId: req.responseId } })).filter((a) => (a.width ?? 0) >= 1000);
    expect(large).toHaveLength(3);
    const copies = listPageCopies();
    expect(copies).toHaveLength(before + 1);
    expect(copies[0].kind).toBe('chatgpt-gallery');
    const text = readPageCopy(copies[0].name)!.toString('utf8');
    const copy = JSON.parse(text) as { kind: string; said: number; large: number; extension: string; stop: string; gallery: { tag: string }[]; opened: { dialogFound: boolean; dialog: { tag: string; name?: string }[] } };
    expect(copy).toMatchObject({ kind: 'chatgpt-gallery', said: 5, large: 3, extension: '3.5.13' });
    expect(copy.stop).toMatch(/step \d+: /);
    expect(copy.gallery.some((e) => e.tag === 'img')).toBe(true);
    expect(copy.opened.dialogFound).toBe(true);
    expect(copy.opened.dialog.some((e) => e.tag === 'button' && e.name === 'Close')).toBe(true);
    // The chat's text is not in it: neither the prompt nor the answer.
    expect(text).not.toContain('Structurecopy');
    expect(done.resultText!.length).toBeGreaterThan(20);
    for (const words of done.resultText!.split(/\n+/).map((l) => l.trim()).filter((l) => l.length > 24).slice(0, 5)) expect(text).not.toContain(words.slice(0, 24));
    const saved = await client.log.findFirst({ where: { taskId: req.taskId, message: { contains: 'Gallery:' } }, orderBy: { createdAt: 'desc' } });
    expect(saved?.message).toContain(`Page structure copies → ${copies[0].name}`);
  }, 200_000);

  // Owner report (2026-12-12, screenshot of a Tigram article): “ChatGPT could not prove whether the ARTICLE prompt was
  // answered: UNCERTAIN: Clicked Send but no new message appeared; cannot prove the prompt was submitted” — after 15 s,
  // the article stopped for review. Each way a Send can go wrong, and what the scripts do now:
  it('owner report: the first Send click is not taken (the prompt stays in the composer): Send is pressed again and the answer saved, sent once', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', sendIgnored: 1 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Write the article about Send Again.');
    const done = await responseDone(req.responseId, 90_000);
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(false);
    expect(done.resultText).toContain('This is the answer to: Write the article about Send Again.');
    expect((await fakeStats()).sends).toBe(1);
  }, 150_000);

  it('owner report: Send is never taken: the page is reloaded once and the prompt typed afresh, then it fails as not sent (never “uncertain”), nothing sent', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', sendIgnored: 99 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Write the article about Send Never.');
    const job = await waitJob(req.responseId, (j) => Boolean(j.error && /did not take the prompt/.test(j.error)), 170_000, 'the not-taken error');
    expect(job.errorCode).not.toBe('UNCERTAIN');
    expect(job.error).toMatch(/it stayed in the composer after Send was pressed twice \(nothing was sent\)\..*reloaded once and it still did not work/);
    expect((await fakeStats()).sends).toBe(0);
  }, 220_000);

  it('owner report: Send is taken but the page shows nothing new: the page is reloaded, the prompt found in the conversation and its answer saved, sent once', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', sendSilent: true };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Write the article about Send Silent.');
    const done = await responseDone(req.responseId, 170_000);
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect(done.resultText).toContain('This is the answer to: Write the article about Send Silent.');
    expect((await fakeStats()).sends).toBe(1);
  }, 220_000);

  it('owner report: the prompt is lost after Send: the page is reloaded, the prompt is not in the conversation, and it stops for review saying so, never sent twice', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', sendLost: true };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Write the article about Send Lost.');
    const done = await responseDone(req.responseId, 200_000);
    expect(done.status).toBe('FAILED');
    expect(done.error).toMatch(/^UNCERTAIN: After Send, ChatGPT emptied the composer but showed no new message; the page was reloaded and the prompt is not in this conversation either/);
    expect((await fakeStats()).sends).toBe(0);
  }, 260_000);

  it('a reload into a new chat: the recorded conversation is opened and the answer recovered (sent once)', async () => {
    fake = { variant: 'standard', mode: 'normal', chunkMs: 500, chunkSize: 10 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Reloaded into a new chat prompt');
    await waitJob(req.responseId, (j) => Boolean(j.progress && JSON.parse(j.progress).conversationUrl), 60_000, 'conversation recorded');
    await chatPage()!.goto('https://chatgpt.com/');
    const done = await responseDone(req.responseId, 120_000);
    expect(done.error).toBeNull();
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect((await fakeStats()).sends).toBe(1);
  });

  // Owner report 2026-12-29: Safe Bio research answered “the six web searches were not completed”.
  it('research opens its new chat with Web search switched on (?hints=search); the chip stays while typing and sending; a plain prompt after it has none', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const research = await request('Research prompt that must search the web', { webSearch: true });
    expect((await responseDone(research.responseId, 120_000)).status).toBe('COMPLETED');
    const seen = () => chatPage()!.evaluate(() => ({ opened: localStorage.getItem('fake:openedWith'), tool: localStorage.getItem('fake:sentWithTool'), prompt: localStorage.getItem('fake:lastPrompt') }));
    expect(await seen()).toEqual({ opened: '?hints=search', tool: 'search', prompt: 'Research prompt that must search the web' });
    // The next prompt of an article starts its own plain new chat: no tool left over from the research chat.
    const plain = await request('Plain prompt in a new chat', { newChat: true });
    expect((await responseDone(plain.responseId, 120_000)).status).toBe('COMPLETED');
    expect(await seen()).toEqual({ opened: '', tool: 'none', prompt: 'Plain prompt in a new chat' });
  });

  it('a sent prompt that is really gone stops for review and says why', async () => {
    fake = { variant: 'standard', mode: 'normal', chunkMs: 500, chunkSize: 5 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Prompt that disappears');
    await waitJob(req.responseId, (j) => Boolean(j.progress && JSON.parse(j.progress).conversationUrl), 60_000, 'conversation recorded');
    const page = chatPage()!;
    await page.evaluate(() => {
      const id = location.pathname.split('/').pop()!;
      const convs = JSON.parse(localStorage.getItem('fake:convs') || '{}');
      convs[id] = { turns: [] };
      localStorage.setItem('fake:convs', JSON.stringify(convs));
    });
    await page.reload();
    const done = await responseDone(req.responseId, 120_000);
    expect(done.status).toBe('FAILED');
    expect(done.error).toMatch(/^UNCERTAIN: The app recorded this prompt as sent/);
    expect(done.error).toContain('restarted after: the ChatGPT page reloaded');
    expect(done.error).toContain('0 user turn(s)');
    expect(done.error).toContain('markers: none of the known markers');
    expect(done.error).toContain('prompt text not on the page');
    expect((await fakeStats()).sends).toBe(1);
  });

  it('reports CONVERSATION_LOST for a stale saved conversation', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Stale conversation prompt', { conversationUrl: 'https://chatgpt.com/c/00000000-0000-4000-8000-000000000000', newChat: false });
    const done = await responseDone(req.responseId);
    expect(done.status).toBe('FAILED');
    expect(done.error).toMatch(/^CONVERSATION_LOST/);
    const task = await client.articleTask.findUniqueOrThrow({ where: { id: req.taskId } });
    expect(task.conversationUrl).toBeNull();
  });

  it('pauses for login instead of automating it', async () => {
    fake = { variant: 'standard', mode: 'login' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Login required prompt');
    const job = await waitJob(req.responseId, (j) => j.errorCode === 'LOGIN', 60_000, 'LOGIN failure');
    expect(job.status).toBe('WAITING');
    const task = await client.articleTask.findUniqueOrThrow({ where: { id: req.taskId } });
    expect(task.status).toBe('LOGIN_REQUIRED');
    expect(task.pausedFor).toBe('chatgpt-login');
    expect((await fakeStats()).sends).toBe(0);
  });

  it('treats a signed-out ChatGPT that still shows its composer as signed out (owner QA report, 3.3.34)', async () => {
    fake = { variant: 'standard', mode: 'login-composer' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Signed-out composer prompt');
    const job = await waitJob(req.responseId, (j) => j.errorCode === 'LOGIN', 60_000, 'LOGIN failure');
    expect(job.status).toBe('WAITING');
    const task = await client.articleTask.findUniqueOrThrow({ where: { id: req.taskId } });
    expect(task.pausedFor).toBe('chatgpt-login');
    expect((await fakeStats()).sends).toBe(0);
  });

  it('waits while the owner completes a human check, and pauses if it is not completed', async () => {
    fake = { variant: 'standard', mode: 'challenge-clears', challengeClearsAfterMs: 3000 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const ok = await request('Challenge clears prompt');
    expect((await responseDone(ok.responseId, 90_000)).status).toBe('COMPLETED');
    await browser.close();
    fake = { variant: 'standard', mode: 'challenge' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const blocked = await request('Challenge stays prompt');
    await waitJob(blocked.responseId, (j) => j.errorCode === 'HUMAN_CHECK', 60_000, 'HUMAN_CHECK failure');
    const task = await client.articleTask.findUniqueOrThrow({ where: { id: blocked.taskId } });
    expect(task.status).toBe('PAUSED');
    expect(task.pausedFor).toBe('chatgpt-human-check');
  });

  it('backs off on a usage limit / 429 and refuses new claims until the window passes', async () => {
    fake = { variant: 'standard', mode: 'usage-limit' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Usage limit prompt');
    const job = await waitJob(req.responseId, (j) => j.errorCode === 'USAGE_LIMIT', 60_000, 'USAGE_LIMIT');
    expect(job.status).toBe('WAITING');
    expect(job.runAt.getTime()).toBeGreaterThan(Date.now() + 60_000);
    const { getRateState } = await import('@/lib/chatgpt/rate');
    const rate = await getRateState();
    expect(new Date(rate.backoffUntil!).getTime()).toBeGreaterThan(Date.now() + 60_000);
    const refused = await jobs.claimChatGPTJob({ installId: 'other', tabId: 'x' });
    expect(refused).toEqual(expect.objectContaining({ reason: 'backoff' }));
    const task = await client.articleTask.findUniqueOrThrow({ where: { id: req.taskId } });
    expect(task.pausedFor).toBe('usage-limit');
  });

  it('closing a tab that owns a job releases it; the next claim reconciles instead of resending', async () => {
    fake = { variant: 'standard', mode: 'normal', chunkMs: 400, chunkSize: 15 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Tab closed mid-run prompt');
    const active = await waitJob(req.responseId, (j) => j.status === 'ACTIVE' && Boolean(j.progress && JSON.parse(j.progress).sent), 60_000, 'sent');
    const tabId = Number(active.claimedByTab);
    await browser.sw.evaluate(async (id) => chrome.tabs.remove(id), tabId);
    await waitFor(async () => (await jobOf(req.responseId)).claimedByTab !== String(tabId), 20_000, 'release');
    const incident = await client.recoveryIncident.findFirst({ where: { taskId: req.taskId, kind: 'UNCERTAIN_PROMPT' } });
    expect(incident).not.toBeNull();
    const done = await responseDone(req.responseId, 120_000);
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect((await fakeStats()).sends).toBe(1);
  });

  it('attaches files only when the job asks for them', async () => {
    fake = { variant: 'standard', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const sharp = (await import('sharp')).default;
    const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#3366aa' } }).png().toBuffer();
    const task = await createTask(client, siteId);
    const { storeImage } = await import('@/images/store');
    const { asset } = await storeImage({ buffer: png, taskId: task.id, role: 'GALLERY', origin: 'UPLOADED' });
    const fresh = await client.articleTask.findUniqueOrThrow({ where: { id: task.id } });
    const res = await jobs.createChatGPTRequest({ task: fresh, stageKey: 'PHOTO_CHECK', attempt: 1, operationId: `${task.id}:PHOTO:a1`, prompt: 'Check the attached photo.', newChat: true, timeoutSec: 120, attachments: [{ mediaAssetId: asset.id, name: 'photo-1.webp', mime: 'image/webp' }] });
    const done = await responseDone(res.responseId);
    expect(done.status).toBe('COMPLETED');
    const files = JSON.parse((await fakeStats()).lastFiles ?? '[]');
    expect(files).toEqual([expect.objectContaining({ name: 'photo-1.webp', type: 'image/webp' })]);
  });

  it('reports missing DOM markers with a debug snapshot instead of hanging', async () => {
    fake = { variant: 'broken', mode: 'normal' };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Broken DOM prompt');
    const job = await waitJob(req.responseId, (j) => Boolean(j.error && /composer did not become ready/.test(j.error)), 60_000, 'composer error');
    const snapshot = JSON.parse(job.progress ?? '{}').failureSnapshot;
    expect(snapshot).toEqual(expect.objectContaining({ composerFound: false, url: 'https://chatgpt.com/' }));
    expect((await fakeStats()).sends).toBe(0);
  });
  it('image answers: waits for the generated image, uploads it to the dashboard and completes with the image', async () => {
    fake = { variant: 'standard', mode: 'normal', answers: ['IMAGE: Here is your illustration.'], chunkMs: 60 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Create one clean editorial illustration based on this approved image brief: a desk with a laptop', { expectImages: true });
    const done = await responseDone(req.responseId, 90_000);
    expect(done.status).toBe('COMPLETED');
    const assets = await client.mediaAsset.findMany({ where: { responseId: req.responseId } });
    expect(assets).toHaveLength(1);
    expect(assets[0].origin).toBe('CHATGPT');
    expect(assets[0].width).toBe(1024);
    expect(assets[0].sourceUrl).toContain('/backend-api/estuary/content?id=file_');
  });

  it("owner report: a picture with unknown markup, and a streaming marker that stays, still completes (earlier tool's rule)", async () => {
    fake = { variant: 'standard', mode: 'normal', answers: ['IMAGE: '], imageMarkup: 'unknown', staleStreaming: true, chunkMs: 60 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Create this image now, landscape (wide) format:\n\nA header with the title "Pulsamento"\n\nOnly create the image — no text answer is needed.', { expectImages: true });
    const done = await responseDone(req.responseId, 150_000);
    expect(done.error).toBeNull();
    expect(done.status).toBe('COMPLETED');
    const assets = await client.mediaAsset.findMany({ where: { responseId: req.responseId } });
    expect(assets).toHaveLength(1);
    expect(assets[0].sourceUrl).toContain('/backend-api/files/download');
  });

  it("owner report: a recovered job takes the answer to its own prompt, not a later prompt's answer in the same chat", async () => {
    fake = { variant: 'standard', mode: 'normal', chunkMs: 500, chunkSize: 4 };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const prompt = 'Featured image prompt that was interrupted';
    const req = await request(prompt);
    await waitJob(req.responseId, (j) => Boolean(j.progress && JSON.parse(j.progress).conversationUrl), 60_000, 'conversation recorded');
    const page = chatPage()!;
    // While the job was interrupted, another article's prompt was answered in the same chat (as in the report).
    await page.evaluate((p) => {
      const id = location.pathname.split('/').pop()!;
      const convs = JSON.parse(localStorage.getItem('fake:convs') || '{}');
      convs[id] = { turns: [{ role: 'user', text: p }, { role: 'assistant', text: 'The answer to the featured prompt.' }, { role: 'user', text: 'Humanize these paragraphs of another article.' }, { role: 'assistant', text: 'Cy Kass is the eldest son of journalist Alex Wagner.' }] };
      localStorage.setItem('fake:convs', JSON.stringify(convs));
    }, prompt);
    await page.reload();
    const done = await responseDone(req.responseId, 120_000);
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect(done.resultText).toContain('The answer to the featured prompt.');
    expect(done.resultText).not.toContain('Cy Kass');
  });

  it("owner report: the chat composer inside a canvas-classed “Work” layout is still found (prompt sent once)", async () => {
    fake = { variant: 'standard', mode: 'normal', workLayout: true };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const req = await request('Final article prompt in the Work layout');
    const done = await responseDone(req.responseId, 120_000);
    expect(done.error).toBeNull();
    expect(done.status).toBe('COMPLETED');
    expect((await fakeStats()).sends).toBe(1);
  });

  // Owner report (malaak compton rock): about 20 s after LONG_ARTICLE the ChatGPT page stopped working — “Send button
  // not available”, then “Chat composer not found” / “did not become ready” — and every Retry ran on the same stuck page.
  async function stickPage(kind: 'composer' | 'send', persists = false) {
    await chatPage()!.evaluate(([k, p]) => (window as unknown as { __fakeStick: (k: string, p: boolean) => void }).__fakeStick(k as string, p as boolean), [kind, persists] as const);
  }

  for (const stuck of ['composer', 'send'] as const) {
    it(`owner report: a page stuck after an answer (${stuck === 'composer' ? 'no composer' : 'no Send button'}) is reloaded and the next prompt is sent once`, async () => {
      fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', answers: ['Long article: alpha.', 'Final article: beta.'] };
      browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
      const first = await request('Write the long article');
      const one = await responseDone(first.responseId, 60_000);
      expect(one.resultText).toContain('alpha');
      await stickPage(stuck);
      const second = await request('Edit the previous long article into a finished article', { conversationUrl: one.conversationUrl, newChat: false });
      const two = await responseDone(second.responseId, 120_000);
      expect(two.error).toBeNull();
      expect(two.status).toBe('COMPLETED');
      expect(two.resultText).toContain('beta');
      expect(two.resultText).not.toContain('alpha');
      expect((await fakeStats()).sends).toBe(2);
    }, 200_000);
  }

  it('owner report: a page that stays stuck after the reload stops with what the page offered; the next attempt gets a freshly loaded page', async () => {
    fake = { variant: 'standard', mode: 'normal', turnMarkup: 'units', answers: ['Long article: alpha.', 'Final article: beta.'] };
    browser = await launchWithExtension({ serverOrigin: server.origin, key, config: () => fake });
    const first = await request('Write the long article');
    const one = await responseDone(first.responseId, 60_000);
    expect(one.resultText).toContain('alpha');
    await stickPage('composer', true);
    const second = await request('Edit the previous long article into a finished article', { conversationUrl: one.conversationUrl, newChat: false });
    const job = await waitJob(second.responseId, (j) => Boolean(j.error && /reloaded/.test(j.error)), 120_000, 'stuck-page error');
    expect(job.error).toMatch(/composer did not become ready/);
    expect(job.error).toMatch(/text boxes on the page: div#prompt-textarea hidden in form/);
    expect((await fakeStats()).sends).toBe(1);
    // The page would work again once loaded afresh (the shown page stays stuck): the retry must reload it first.
    await chatPage()!.evaluate(() => localStorage.removeItem('fake:stuck'));
    const two = await responseDone(second.responseId, 120_000);
    expect(two.status).toBe('COMPLETED');
    expect(two.resultText).toContain('beta');
    expect((await fakeStats()).sends).toBe(2);
  }, 240_000);
});
