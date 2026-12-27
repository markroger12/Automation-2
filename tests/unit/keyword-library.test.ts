import { beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { setupTestDb } from '../helpers/test-db';

/**
 * Owner request (2026-12-27): a Keywords option with every keyword used before and the ones the owner adds, in the
 * owner's sheet format; when writing for a website, random keywords from it in the chosen quantity, never one already
 * used on that website.
 */
let client: PrismaClient;
let lib: typeof import('@/lib/keywords/library');
let siteA: string;
let siteB: string;

// The owner's sheet, as pasted from a spreadsheet (tabs; empty entries in the secondary list).
const SHEET = [
  'Primary Keyword\tSecondary Keywords\tTitle\tRelated Details',
  "kolleen maria gipson\tkolleen maria gipson age,kolleen maria gipson ms jackson,erykah badu kolleen maria gipson,kolleen maria gipson grandchildren,,,,,kolleen maria gipson children,kolleen maria gipson william wright jr.\tWho is kolleen maria gipson? All about Erykah Badu's mother\tErykah Badu's mother",
  "Kimberly Buffington\tkimberly buffington net worth,kimberly buffington age,,,,,,kimberly buffington twins\tWho is Kimberly Buffington? All about Dennis Quaid's ex-wife\tDennis Quaid's ex-wife",
  "marcy gumbel\tmarcy gumbel greg gumbel wife,marcy gumbel age\tWho is marcy gumbel? All about Greg Gumbel's wife\tGreg Gumbel's wife",
  "Francie Frane\tfrancie frane age,dog the bounty hunter wife francie frane\tWho is Francie Frane? All about Duane Chapman's wife\tDuane Chapman's wife",
  "Ava McEnroe\tava mcenroe age\tWho is Ava McEnroe? All about John McEnroe's daughter\tJohn McEnroe's daughter",
  "dorothy carlson\tdorothy carlson age\tWho is dorothy carlson? All about Tucker Carlson's daughter\tTucker Carlson's daughter",
].join('\n');

beforeAll(async () => {
  ({ client } = await setupTestDb());
  const { seedAll } = await import('@/lib/seed');
  await seedAll(client);
  lib = await import('@/lib/keywords/library');
  const websites = await import('@/lib/websites');
  siteA = (await websites.createWebsite({ name: 'Pair Magazine', publicUrl: 'https://pair.example', language: 'en', targetCountry: 'United States', timezone: 'UTC' })).id;
  siteB = (await websites.createWebsite({ name: 'News Written', publicUrl: 'https://news.example', language: 'en', targetCountry: 'United States', timezone: 'UTC' })).id;
  await client.category.createMany({ data: [{ websiteId: siteA, externalId: 3, name: 'Celebrity', slug: 'celebrity' }, { websiteId: siteB, externalId: 3, name: 'Celebrity', slug: 'celebrity' }] });
});

describe('the keyword library', () => {
  it('fetches the keywords used before, adds the owner’s sheet (with Related Details), and merges a keyword pasted again', async () => {
    const create = await import('@/lib/tasks/create');
    // Written before the library existed: an article on Pair Magazine.
    await create.createArticleTask({ moduleKey: 'celebrity2-writer', keyword: 'Evelyn Melendez', secondaryKeywords: ['evelyn melendez age'], exampleTitle: "Who Is Evelyn Melendez? Meet Jordan Knight's Wife", websiteId: siteA, idempotencyKey: 'kw:old-1' }, { source: 'SINGLE', enqueue: false });

    const first = await lib.listKeywords({});
    expect(first.fetched).toBe(1);
    expect(first.rows[0]).toMatchObject({ keyword: 'Evelyn Melendez', source: 'HISTORY', title: "Who Is Evelyn Melendez? Meet Jordan Knight's Wife", secondaryKeywords: ['evelyn melendez age'], usedOn: [{ websiteId: siteA, websiteName: 'Pair Magazine' }] });
    // Fetched once: not added again.
    expect((await lib.listKeywords({})).fetched).toBe(0);

    const res = await lib.addKeywords({ text: SHEET });
    expect(res).toMatchObject({ added: 6, updated: 0, skipped: [] });
    const all = await lib.listKeywords({ limit: 100 });
    expect(all.total).toBe(7);
    const kolleen = all.rows.find((r) => r.keyword === 'kolleen maria gipson')!;
    expect(kolleen).toMatchObject({ source: 'MANUAL', title: "Who is kolleen maria gipson? All about Erykah Badu's mother", relatedDetails: "Erykah Badu's mother", usedOn: [] });
    // The empty entries of the sheet (",,,,,") are not keywords.
    expect(kolleen.secondaryKeywords).toEqual(['kolleen maria gipson age', 'kolleen maria gipson ms jackson', 'erykah badu kolleen maria gipson', 'kolleen maria gipson grandchildren', 'kolleen maria gipson children', 'kolleen maria gipson william wright jr.']);

    // Pasted again with another secondary keyword and a new title: merged, not doubled.
    const again = await lib.addKeywords({ text: 'Primary Keyword\tSecondary Keywords\tTitle\tRelated Details\nKolleen Maria Gipson\tkolleen maria gipson age,kolleen maria gipson husband\tKolleen Maria Gipson: Erykah Badu’s Mother\t' });
    expect(again).toMatchObject({ added: 0, updated: 1 });
    const merged = (await lib.listKeywords({ q: 'kolleen' })).rows[0];
    expect(merged.title).toBe('Kolleen Maria Gipson: Erykah Badu’s Mother');
    expect(merged.relatedDetails).toBe("Erykah Badu's mother");
    expect(merged.secondaryKeywords).toContain('kolleen maria gipson husband');
    expect(merged.secondaryKeywords.filter((s) => s === 'kolleen maria gipson age')).toHaveLength(1);
    // Search finds the related details too.
    expect((await lib.listKeywords({ q: 'tucker carlson' })).rows.map((r) => r.keyword)).toEqual(['dorothy carlson']);
  });

  it('suggests random unused keywords for a website in the chosen quantity, never one already used there', async () => {
    const create = await import('@/lib/tasks/create');
    // Used on Pair Magazine: an article, a workflow keyword and a published post.
    await create.createArticleTask({ moduleKey: 'celebrity2-writer', keyword: 'Kimberly Buffington', websiteId: siteA, idempotencyKey: 'kw:used-1' }, { source: 'SINGLE', enqueue: false });
    const wf = await client.workflow.create({ data: { websiteId: siteA, name: 'Pair workflow' } });
    await client.workflowKeyword.create({ data: { workflowId: wf.id, keyword: 'Marcy Gumbel', normalizedKeyword: 'marcy gumbel', position: 1 } });
    await client.linkTarget.create({ data: { websiteId: siteA, wpPostId: 77, url: 'https://pair.example/francie-frane/', title: 'Who Is Francie Frane?', keyword: 'Francie Frane', status: 'ACTIVE' } });
    // A cancelled article does not use the keyword.
    const { task } = await create.createArticleTask({ moduleKey: 'celebrity2-writer', keyword: 'Ava McEnroe', websiteId: siteA, idempotencyKey: 'kw:cancelled' }, { source: 'SINGLE', enqueue: false });
    await client.articleTask.update({ where: { id: task.id }, data: { status: 'CANCELLED' } });

    const used = new Set(['evelyn melendez', 'kimberly buffington', 'marcy gumbel', 'francie frane']);
    let seq = 0;
    const rnd = () => [0.9, 0.1, 0.5, 0.3][seq++ % 4];
    const s = await lib.suggestKeywords({ websiteId: siteA, count: 2 }, rnd);
    expect(s.websiteName).toBe('Pair Magazine');
    expect(s.available).toBe(3); // kolleen, ava (cancelled there), dorothy
    expect(s.suggestions).toHaveLength(2);
    for (const k of s.suggestions) expect(used.has(k.keyword.toLowerCase())).toBe(false);
    // As many as there are, and keywords already in the keyword box are not suggested again.
    const rest = await lib.suggestKeywords({ websiteId: siteA, count: 50, exclude: ['Dorothy Carlson'] });
    expect(rest.suggestions.map((k) => k.keyword).sort()).toEqual(['Ava McEnroe', 'Kolleen Maria Gipson']);
    // Another website: everything is unused there.
    expect((await lib.suggestKeywords({ websiteId: siteB, count: 100 })).available).toBe(7);
    // The page's filter for a website agrees.
    const unused = await lib.listKeywords({ websiteId: siteA, usage: 'unused', limit: 100 });
    expect(unused.counts).toEqual({ all: 7, used: 4, unused: 3 });
    expect((await lib.listKeywords({ websiteId: siteA, usage: 'used', limit: 100 })).rows.every((r) => r.usedOn.some((u) => u.websiteId === siteA))).toBe(true);

    // Once a suggested keyword is written there (a campaign creates its article), it is never suggested there again.
    const svc = await import('@/lib/campaigns/service');
    const { campaign } = await svc.createCampaign({ text: 'Primary Keyword\tSecondary Keywords\tTitle\tRelated Details\ndorothy carlson\tdorothy carlson age\tWho is dorothy carlson? All about Tucker Carlson\'s daughter\tTucker Carlson\'s daughter', websiteId: siteA, defaultWriter: 'celebrity2-writer' });
    // “Related Details” is read (no “unknown column” note) and kept as the line's notes.
    const row = await client.campaignRow.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(row.notes).toBe("Related details: Tucker Carlson's daughter");
    expect(row.exampleTitle).toBe("Who is dorothy carlson? All about Tucker Carlson's daughter");
    expect((await lib.suggestKeywords({ websiteId: siteA, count: 50 })).suggestions.map((k) => k.keyword).sort()).toEqual(['Ava McEnroe', 'Kolleen Maria Gipson']);
  });

  it('removing a keyword hides it for good (not fetched back from the articles); pasting it again brings it back', async () => {
    const before = await lib.listKeywords({ q: 'evelyn' });
    expect(before.rows).toHaveLength(1);
    expect(await lib.deleteKeywords({ ids: [before.rows[0].id] })).toEqual({ deleted: 1 });
    expect((await lib.listKeywords({ q: 'evelyn' })).rows).toHaveLength(0);
    expect((await lib.listKeywords({})).fetched).toBe(0);
    expect((await lib.suggestKeywords({ websiteId: siteB, count: 100 })).suggestions.map((k) => k.keyword)).not.toContain('Evelyn Melendez');
    await lib.addKeywords({ text: 'Evelyn Melendez' });
    expect((await lib.listKeywords({ q: 'evelyn' })).rows[0]).toMatchObject({ keyword: 'Evelyn Melendez', source: 'MANUAL' });
  });

  it('puts suggestions into a keyword box in the owner’s format, or keeps a box’s own simple format', async () => {
    const { addToKeywordBox, keywordsInBox } = await import('@/components/suggest-keywords');
    const { parseImport } = await import('@/lib/campaigns/parse');
    const entry = { id: '1', keyword: 'Garrett Reid', secondaryKeywords: ['garrett reid death', 'andy reid son'], title: "Who is Garrett Reid? All about Andy Reid's son", relatedDetails: "Andy Reid's son", source: 'MANUAL' as const, createdAt: '', usedOn: [] };
    const sheet = addToKeywordBox('', [entry])!;
    expect(sheet.split('\n')[0]).toBe('Primary Keyword\tSecondary Keywords\tTitle\tRelated Details');
    const parsed = parseImport(sheet);
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ keyword: 'Garrett Reid', secondaryKeywords: ['garrett reid death', 'andy reid son'], exampleTitle: "Who is Garrett Reid? All about Andy Reid's son", relatedDetails: "Andy Reid's son" });
    // Added to the same sheet, and to one-keyword-per-line text in the line format.
    expect(parseImport(addToKeywordBox(sheet, [{ ...entry, keyword: 'Ava McEnroe' }])!).rows.map((r) => r.keyword)).toEqual(['Garrett Reid', 'Ava McEnroe']);
    const lines = addToKeywordBox('Tom Kaulitz Heidi Klum', [entry])!;
    expect(parseImport(lines).rows.map((r) => [r.keyword, r.exampleTitle, r.relatedDetails])).toEqual([
      ['Tom Kaulitz Heidi Klum', null, null],
      ['Garrett Reid', "Who is Garrett Reid? All about Andy Reid's son", "Andy Reid's son"],
    ]);
    // A CSV with other columns cannot be mixed.
    expect(addToKeywordBox('keyword,website\nX Y,Pair Magazine', [entry])).toBeNull();
    expect(keywordsInBox(sheet)).toEqual(['Garrett Reid']);
  });
});
