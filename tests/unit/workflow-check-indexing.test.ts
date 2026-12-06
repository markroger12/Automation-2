import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';

/**
 * Owner request (2026-12-06, screenshot of the keyword queue's selection bar): “check indexing ka option add krde na
 * throw serper ai” — whether the selected keywords' posts are on Google now, with the same Google search as the daily
 * check (Serper, `site:` + the post's address). A fake Serper shows the URLs in `onGoogle`.
 */
let client: PrismaClient;
let wf: typeof import('@/lib/workflow/service');
let siteId: string;
let workflowId: string;
const onGoogle = new Set<string>();
const queries: string[] = [];
let serper: http.Server;
let failNext = false;

beforeAll(async () => {
  ({ client } = await setupTestDb());
  const { seedAll } = await import('@/lib/seed');
  await seedAll(client);
  wf = await import('@/lib/workflow/service');
  const websites = await import('@/lib/websites');
  siteId = (await websites.createWebsite({ name: 'Techeflux', publicUrl: 'https://techeflux.example', language: 'en', targetCountry: 'United States', timezone: 'America/New_York' })).id;
  workflowId = (await client.workflow.create({ data: { websiteId: siteId, name: 'Techeflux workflow', requestIndexing: true } })).id;
  serper = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.headers['x-api-key'] !== 'serper-test-key') return void res.writeHead(401).end('{}');
      if (failNext) {
        failNext = false;
        return void res.writeHead(429).end('{}');
      }
      const { q } = JSON.parse(body) as { q: string };
      queries.push(q);
      // Google shows its own spelling of the address (here “www.” and no trailing slash).
      const norm = (u: string) => u.replace(/^site:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
      const organic = [...onGoogle].filter((u) => norm(u) === norm(q)).map((link) => ({ link, title: 'x' }));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ organic }));
    });
  });
  await new Promise<void>((r) => serper.listen(0, '127.0.0.1', r));
  (await import('@/lib/gsc/google-index')).setIndexCheckEndpointForTests(`http://127.0.0.1:${(serper.address() as AddressInfo).port}/search`);
  process.env.SERPER_API_KEY = 'serper-test-key';
});

afterAll(async () => {
  delete process.env.SERPER_API_KEY;
  await new Promise<void>((r) => serper.close(() => r()));
});

let position = 0;
const keyword = (name: string, data: { status: string; publishedUrl?: string | null; indexCheckAt?: Date | null }) =>
  client.workflowKeyword.create({ data: { workflowId, keyword: name, normalizedKeyword: name, position: ++position, publishedAt: data.publishedUrl ? new Date('2026-12-05T12:00:00Z') : null, ...data } });
const row = (id: string) => client.workflowKeyword.findUniqueOrThrow({ where: { id } });

describe('Check indexing (owner request 2026-12-06)', () => {
  it('searches Google now: a post Google shows becomes indexed (its waiting request cancelled); the others say so and keep their schedule', async () => {
    const found = await keyword('lumis albert beyince', { status: 'INDEXING_REQUESTED', publishedUrl: 'https://techeflux.example/lumis-albert-beyince/', indexCheckAt: new Date('2026-12-07T12:00:00Z') });
    const notYet = await keyword('jasper breckenridge johnson', { status: 'PUBLISHED', publishedUrl: 'https://techeflux.example/jasper-breckenridge-johnson/', indexCheckAt: new Date('2026-12-07T13:00:00Z') });
    const waiting = await keyword('lavelda fann', { status: 'WAITING' });
    onGoogle.add('https://www.techeflux.example/lumis-albert-beyince');
    const request = await client.queueJob.create({ data: { queue: 'gsc', kind: 'gsc.request-indexing', idempotencyKey: `gsc-index:${found.id}`, status: 'WAITING', payload: '{}' } });

    const r = await wf.keywordAction(siteId, { keywordIds: [found.id, notYet.id, waiting.id], action: 'check-indexing' });
    expect(r.changed).toBe(1);
    expect(r.notes[0]).toBe('Google search: 1 on Google, 1 not in Google search yet, 1 not published yet.');
    expect(queries).toEqual(['site:techeflux.example/lumis-albert-beyince/', 'site:techeflux.example/jasper-breckenridge-johnson/']);

    expect(await row(found.id)).toMatchObject({ status: 'INDEXED', indexCheckAt: null });
    expect((await row(found.id)).indexingStatus).toMatch(/^Google: found in Google search \(site:techeflux\.example\/lumis-albert-beyince\/\) · checked .* \(Check indexing\)$/);
    expect((await client.queueJob.findUniqueOrThrow({ where: { id: request.id } })).status).toBe('CANCELLED');

    const later = await row(notYet.id);
    expect(later).toMatchObject({ status: 'PUBLISHED', indexCheckAt: new Date('2026-12-07T13:00:00Z') });
    expect(later.indexingStatus).toMatch(/^Google: not in Google search yet \(site:techeflux\.example\/jasper-breckenridge-johnson\/, 0 result\(s\), checked .* with Check indexing\)\. The next automatic search is at 2026-12-07T13:00:00\.000Z\.$/);
    expect((await row(waiting.id)).status).toBe('WAITING');
  });

  it('an indexed post that this search does not show stays indexed; a search API error is reported and changes nothing', async () => {
    const kw = await keyword('indexed before', { status: 'INDEXED', publishedUrl: 'https://techeflux.example/indexed-before/' });
    const r = await wf.keywordAction(siteId, { keywordIds: [kw.id], action: 'check-indexing' });
    expect(r.notes[0]).toBe('Google search: 0 on Google, 1 not in Google search yet.');
    expect(await row(kw.id)).toMatchObject({ status: 'INDEXED' });
    expect((await row(kw.id)).indexingStatus).toMatch(/it was found in Google search before, so it stays indexed\.$/);

    const other = await keyword('limit reached', { status: 'PUBLISHED', publishedUrl: 'https://techeflux.example/limit-reached/' });
    failNext = true;
    const failed = await wf.keywordAction(siteId, { keywordIds: [other.id], action: 'check-indexing' });
    expect(failed.notes).toEqual(['Google search: 0 on Google, 0 not in Google search yet, 1 not checked.', '“limit reached”: Google search not checked (Serper says the credits or the rate limit are used up).']);
    expect(await row(other.id)).toMatchObject({ status: 'PUBLISHED', indexingStatus: null });
  });

  it('without a Serper key it says what to add, and searches nothing', async () => {
    const kw = await keyword('no key', { status: 'PUBLISHED', publishedUrl: 'https://techeflux.example/no-key/' });
    delete process.env.SERPER_API_KEY;
    try {
      const before = queries.length;
      await expect(wf.keywordAction(siteId, { keywordIds: [kw.id], action: 'check-indexing' })).rejects.toThrow(/needs a Serper key: add SERPER_API_KEY/);
      expect(queries.length).toBe(before);
    } finally {
      process.env.SERPER_API_KEY = 'serper-test-key';
    }
  });
});
