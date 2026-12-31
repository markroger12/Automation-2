import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';
import { createTask, createWebsite } from '../helpers/fixtures';
import { startAgentServer } from '../helpers/agent-server';
import { waitFor } from '../helpers/extension';
import type { FakeChatGptConfig } from '../fixtures/fake-chatgpt';

/**
 * Owner request: “the browser inside the app”. The desktop app's REAL ChatGPT tab (desktop/chatgpt-tab.cjs, its agent,
 * preload and shim, and the extension's own ChatGPT scripts) runs in Electron (tests/fixtures/desktop-chatgpt-harness.cjs)
 * against the FAKE ChatGPT page, and talks to the same agent handlers as the dashboard with the app's key. These are
 * not live ChatGPT tests. Needs desktop/node_modules (npm ci in desktop/); on Linux without a display, xvfb-run.
 */
const repo = path.resolve(__dirname, '..', '..');
const electron = path.join(repo, 'desktop', 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
const KEY = 'desktop-test-key-'.padEnd(48, 'x');

let client: PrismaClient;
let server: Awaited<ReturnType<typeof startAgentServer>>;
let jobs: typeof import('@/lib/chatgpt/jobs');
let siteId: string;
let app: { child: ChildProcess; lines: string[]; dir: string; fakeFile: string } | null = null;

async function request(prompt: string, opts: { expectImages?: boolean; expectGallery?: boolean } = {}) {
  const task = await createTask(client, siteId, { keyword: prompt.slice(0, 30) });
  const fresh = await client.articleTask.findUniqueOrThrow({ where: { id: task.id } });
  const res = await jobs.createChatGPTRequest({ task: fresh, stageKey: 'TITLES', attempt: 1, operationId: `${task.id}:TITLES:a1`, prompt, newChat: true, timeoutSec: 180, expectImages: opts.expectImages, expectGallery: opts.expectGallery });
  return { taskId: task.id, ...res };
}

function launch(fake: FakeChatGptConfig, opts: { hidden?: boolean; covered?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bas-desktop-chatgpt-'));
  const fakeFile = path.join(dir, 'fake.json');
  fs.writeFileSync(fakeFile, JSON.stringify(fake));
  const args = [path.join(repo, 'tests', 'fixtures', 'desktop-chatgpt-harness.cjs'), `--origin=${server.origin}`, `--key=${KEY}`, `--fake=${fakeFile}`, `--dir=${dir}`];
  if (opts.hidden) args.push('--hidden=1');
  if (opts.covered) args.push('--covered=1');
  // Chromium refuses to start as root without this (test containers only; the app never runs as root).
  if (process.getuid?.() === 0) args.push('--no-sandbox');
  const headless = process.platform === 'linux' && !process.env.DISPLAY;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  // Its own process group (not on Windows): stopping the test stops xvfb-run and the Electron it started. Killing
  // xvfb-run alone left the app running, whose agent then claimed the next test's prompt (the sign-in test timed out).
  const detached = process.platform !== 'win32';
  const child = headless ? spawn('xvfb-run', ['-a', electron, ...args], { env, detached }) : spawn(electron, args, { env, detached });
  const lines: string[] = [];
  const read = (d: Buffer) => lines.push(...d.toString('utf8').split('\n').filter(Boolean));
  child.stdout!.on('data', read);
  child.stderr!.on('data', read);
  return (app = { child, lines, dir, fakeFile });
}

/** Every ChatGPT tab's page (the agent opens more while prompts wait). */
const lastPages = () => {
  const line = [...(app?.lines ?? [])].reverse().find((l) => l.startsWith('PAGES '));
  return line ? (JSON.parse(line.slice(6)) as { stats: { sends: number; lastPrompt: string | null } | null; url: string }[]) : null;
};

const lastPage = () => {
  const line = [...(app?.lines ?? [])].reverse().find((l) => l.startsWith('PAGE '));
  return line ? (JSON.parse(line.slice(5)) as { bridge: string; chrome: string; runtime: string; stats: { sends: number; lastPrompt: string | null } | null; url: string }) : null;
};

async function responseDone(responseId: string, timeoutMs = 90_000) {
  return waitFor(
    async () => {
      const r = await client.chatGPTResponse.findUniqueOrThrow({ where: { id: responseId } });
      return r.status !== 'PENDING' ? r : null;
    },
    timeoutMs,
    'ChatGPT response',
    1000,
  ).catch((e) => {
    throw new Error(`${(e as Error).message}\n--- app output ---\n${app?.lines.slice(-60).join('\n')}`);
  });
}

beforeAll(async () => {
  ({ client } = await setupTestDb());
  const { seedAll } = await import('@/lib/seed');
  await seedAll(client);
  const { updateSettings } = await import('@/lib/settings');
  await updateSettings({ advanced: { humanCheckPauseMinutes: 0.1, extensionBusyPollSec: 1, extensionIdlePollSec: 5, composerReadyTimeoutSec: 8 } });
  jobs = await import('@/lib/chatgpt/jobs');
  process.env.BAS_DESKTOP_AGENT_KEY = KEY;
  server = await startAgentServer();
  siteId = (await createWebsite(client)).id;
});

afterEach(async () => {
  if (app) {
    try {
      if (process.platform !== 'win32' && app.child.pid) process.kill(-app.child.pid, 'SIGTERM');
      else app.child.kill('SIGTERM');
    } catch {
      app.child.kill('SIGTERM');
    }
    await new Promise((r) => setTimeout(r, 500));
    fs.rmSync(app.dir, { recursive: true, force: true });
    app = null;
  }
  await client.queueJob.updateMany({ where: { status: { in: ['WAITING', 'ACTIVE'] } }, data: { status: 'CANCELLED' } });
});

afterAll(async () => {
  delete process.env.BAS_DESKTOP_AGENT_KEY;
  await server?.close();
});

describe.skipIf(!fs.existsSync(electron))("the desktop app's ChatGPT tab against a fake ChatGPT page", () => {
  it('one stored prompt → one saved answer, with the extension scripts in a world the page never sees', async () => {
    const { EXPECTED_EXTENSION_VERSION } = await import('@/lib/agent/version');
    launch({ variant: 'standard', mode: 'normal' });
    const req = await request('Generate several credible titles for "Tom Kaulitz Heidi Klum".\nRecommended Title: <best>');
    const done = await responseDone(req.responseId);
    expect(done.status).toBe('COMPLETED');
    expect(done.resultText).toContain('## Answer heading');
    expect(done.resultText).toContain('| Full Name | Example Person |');
    expect(done.conversationUrl).toMatch(/^https:\/\/chatgpt\.com\/c\/[0-9a-f-]{36}$/);
    // The app's own agent did it (its install id and the scripts' version).
    const agent = await client.workerStatus.findUniqueOrThrow({ where: { id: 'extension:desktop-app' } });
    expect(agent.version).toBe(EXPECTED_EXTENSION_VERSION);
    await waitFor(async () => (lastPage()?.stats?.sends ?? 0) >= 1, 10_000, 'page counters', 500);
    const page = lastPage()!;
    expect(page.stats!.sends).toBe(1);
    expect(page.stats!.lastPrompt?.replace(/\s+/g, ' ').trim()).toBe('Generate several credible titles for "Tom Kaulitz Heidi Klum". Recommended Title: <best>');
    // ChatGPT's own page never sees the app's channel or a chrome.runtime.
    expect(page.bridge).toBe('undefined');
    expect(page.runtime).toBe('undefined');
  });

  it('owner report (2026-11-08): two prompts at once run in two ChatGPT tabs (one shown, the other underneath), each sent once', async () => {
    // A slow answer: the first prompt is still running when the second waits.
    launch({ variant: 'standard', mode: 'normal', answerDelayMs: 8000 });
    const a = await request('First parallel prompt about Tom Kaulitz');
    const b = await request('Second parallel prompt about Heidi Klum');
    const [doneA, doneB] = await Promise.all([responseDone(a.responseId, 120_000), responseDone(b.responseId, 120_000)]);
    expect([doneA.status, doneB.status]).toEqual(['COMPLETED', 'COMPLETED']);
    // A second tab was opened in the window; each prompt was claimed by its own tab, and they ran at the same time.
    expect(app!.lines).toContain('TABS 2');
    const [jobA, jobB] = await Promise.all([a, b].map((r) => client.queueJob.findFirstOrThrow({ where: { relatedId: r.responseId } })));
    expect([jobA.claimedByTab, jobB.claimedByTab].sort()).toEqual(['app-1', 'app-2']);
    const [first, second] = [jobA, jobB].sort((x, y) => x.startedAt!.getTime() - y.startedAt!.getTime());
    expect(second.startedAt!.getTime()).toBeLessThan(first.finishedAt!.getTime());
    expect(doneA.conversationUrl).not.toBe(doneB.conversationUrl);
    // Each prompt was sent once. The fake page keeps its counters in localStorage, which every ChatGPT tab of the one
    // sign-in shares (as tabs of one browser do): two sends in all, and two pages show them.
    const pages = await waitFor(async () => {
      const p = lastPages();
      return p && p.length === 2 && p.every((x) => x.stats?.sends === 2) ? p : null;
    }, 15_000, 'two pages and two sends in all', 500).catch((e) => {
      throw new Error(`${(e as Error).message}\nPAGES ${JSON.stringify(lastPages())}\n--- app output ---\n${app?.lines.filter((l) => !l.startsWith('PAGE')).slice(-40).join('\n')}`);
    });
    expect(pages).toHaveLength(2);
    // The dashboard was told about both tabs.
    const agent = await client.workerStatus.findUniqueOrThrow({ where: { id: 'extension:desktop-app' } });
    expect(JSON.stringify(agent)).toContain('app-2');
  });

  it('recovers the answer after the page reloads mid-generation without resending the prompt', async () => {
    launch({ variant: 'standard', mode: 'normal', chunkMs: 400, chunkSize: 15 });
    const req = await request('Interrupted completion prompt');
    await waitFor(
      async () => {
        const j = await client.queueJob.findFirstOrThrow({ where: { relatedId: req.responseId } });
        return Boolean(j.progress && JSON.parse(j.progress).sent);
      },
      60_000,
      'prompt sent',
      500,
    );
    fs.writeFileSync(path.join(app!.dir, 'command'), 'reload');
    const done = await responseDone(req.responseId);
    expect(done.status).toBe('COMPLETED');
    expect(done.recovered).toBe(true);
    expect(done.resultText).toContain('final paragraph');
    await new Promise((r) => setTimeout(r, 1500));
    expect(lastPage()?.stats?.sends).toBe(1);
  });

  it('image answers: the picture is fetched with the tab\'s own ChatGPT session and uploaded to the dashboard', async () => {
    launch({ variant: 'standard', mode: 'normal', answers: ['IMAGE: Here is your illustration.'], chunkMs: 60 });
    const req = await request('Create one clean editorial illustration based on this approved image brief: a desk with a laptop', { expectImages: true });
    const done = await responseDone(req.responseId);
    expect(done.status).toBe('COMPLETED');
    const assets = await client.mediaAsset.findMany({ where: { responseId: req.responseId } });
    expect(assets).toHaveLength(1);
    expect(assets[0].origin).toBe('CHATGPT');
    expect(assets[0].width).toBe(1024);
    expect(assets[0].sourceUrl).toContain('/backend-api/estuary/content?id=file_');
  });

  // Owner report (2026-12-05, 23 page structure copies from 2026-11-15 to 12-04, every one “step 1: no large picture in
  // the viewer”): ChatGPT's gallery showed 3 tiles with “4”, “6”, “10”…, and every article got the 3 tiles' photos. The
  // app's ChatGPT tab was not on screen, so its page drew nothing: the click's opening animation never ran and the
  // viewer's picture never loaded. The page still said it was visible (the tab keeps working in the background), so the
  // scripts never asked to come to the front. Here the tab is out of the window the same way.
  it.each([
    ['out of the window (as in the tray)', 'hidden'],
    ['under another page (as under the dashboard)', 'covered'],
    ['on screen', 'shown'],
  ] as const)('owner report: ChatGPT\'s gallery (3 tiles with “6”, its real viewer) in a ChatGPT tab %s: all 6 photos are saved', async (_where, place) => {
    launch({ variant: 'standard', mode: 'normal', turnMarkup: 'units', galleryCount: 6, galleryShown: 3, galleryViewer: 'codex', galleryLayer: true }, { hidden: place === 'hidden', covered: place === 'covered' });
    const req = await request('Search the web for real photos of Leonie Testsworth and show them as an image gallery.', { expectGallery: true });
    const done = await responseDone(req.responseId, 200_000);
    expect(done.status).toBe('COMPLETED');
    const large = (await client.mediaAsset.findMany({ where: { responseId: req.responseId } })).filter((a) => (a.width ?? 0) >= 1000);
    expect(new Set(large.map((a) => a.sha256)).size).toBe(6);
    // The answer is marked done before its log line is written (after the page structure copy is saved to a file), so
    // wait for the line: reading it at once failed on the Windows build when the copy took longer (2026-12-31).
    const saved = await waitFor(() => client.log.findFirst({ where: { taskId: req.taskId, message: { contains: 'Gallery:' } }, orderBy: { createdAt: 'desc' } }), 15_000, 'the gallery log line', 200);
    expect(saved.message).toContain('3 picture(s) in the gallery (0 not shown by the page), 6 opened large');
    expect(saved?.message).toContain('the gallery says 6');
    expect(saved?.message).toContain('the viewer counts 6');
    expect(saved?.message).toContain('viewer stepped by: Next');
    // Only a tab that is not drawn comes to the front, and the app shows what it showed before once the photos are
    // taken. A tab under another page may be drawn or not, depending on the system and on when it was last on screen
    // (here on Linux it was drawn just after loading and no longer at the gallery): either way every photo is saved,
    // and the output says which it was (for the Windows build's run of this test).
    const fronts = app!.lines.filter((l) => /^(UN)?FRONT/.test(l));
    console.log(`ChatGPT tab ${place}: ${app!.lines.find((l) => l.startsWith('DRAWN ')) ?? 'DRAWN ?'} after loading; at the gallery: ${fronts.length ? fronts.join(', ') : 'drawn, not brought to the front'}`);
    const fronted = place === 'hidden' || (place === 'covered' && fronts.length > 0);
    if (place === 'hidden') expect(app!.lines).toContain('DRAWN no');
    if (fronted) {
      expect(fronts).toEqual(['FRONT app-1 gallery', 'UNFRONT app-1']);
      expect(saved?.message).toContain('the ChatGPT tab was not on screen (brought to the front)');
    } else {
      expect(fronts).toEqual([]);
      expect(saved?.message).not.toContain('not on screen');
    }
    expect(lastPage()?.stats?.sends).toBe(1);
  }, 240_000);

  it('a sign-in page is never automated: the job waits for the owner, who is told in the app', async () => {
    launch({ variant: 'standard', mode: 'login' });
    const req = await request('Login required prompt');
    const job = await waitFor(
      async () => {
        const j = await client.queueJob.findFirstOrThrow({ where: { relatedId: req.responseId } });
        return j.errorCode === 'LOGIN' ? j : null;
      },
      90_000,
      'LOGIN failure',
      1000,
    ).catch((e) => {
      throw new Error(`${(e as Error).message}\n--- app output ---\n${app?.lines.slice(-60).join('\n')}`);
    });
    expect(job.status).toBe('WAITING');
    const task = await client.articleTask.findUniqueOrThrow({ where: { id: req.taskId } });
    expect(task.status).toBe('LOGIN_REQUIRED');
    expect(task.pausedFor).toBe('chatgpt-login');
    expect(app!.lines.some((l) => l.startsWith('NOTIFY ') && l.includes('ChatGPT asks you to sign in'))).toBe(true);
    expect(app!.lines).toContain('FRONT app-1'); // the tab that shows the sign-in comes to the front
    expect(lastPage()?.stats?.sends ?? 0).toBe(0);
  });
});
