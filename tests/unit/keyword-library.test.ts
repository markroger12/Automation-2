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

/**
 * Answer the waiting keyword checks as ChatGPT would (through the same job bridge the extension uses): `decide` gives
 * “EN | PERSON” and so on for each keyword line of the prompt. Returns how many prompts were answered.
 */
async function answerChecks(decide: (keyword: string) => string = () => 'EN | PERSON'): Promise<number> {
  const jobs = await import('@/lib/chatgpt/jobs');
  let answered = 0;
  for (;;) {
    const claim = await jobs.claimChatGPTJob({ installId: 'test', tabId: `k${answered}` });
    if (!('job' in claim)) break;
    expect(claim.payload.stageKey).toBe('KEYWORD_CHECK');
    expect(claim.payload.newChat).toBe(true);
    const lines = [...claim.payload.prompt.matchAll(/^(\d+)\. ([^|]+?) \|/gm)].map((m) => `${m[1]} | ${decide(m[2].trim())}`);
    await jobs.completeChatGPTJob({ jobId: claim.job.id, tabId: `k${answered}`, text: lines.join('\n'), images: [], conversationUrl: 'https://chatgpt.com/c/11111111-2222-4333-8444-555555555555' });
    answered++;
  }
  return answered;
}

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
    // The sheet's keywords are only guessed English celebrity keywords until ChatGPT confirms them: only a keyword
    // whose own article shows its language and writer (Ava McEnroe's cancelled one) can be suggested before that.
    expect((await lib.suggestKeywords({ websiteId: siteA, count: 50 })).suggestions.map((k) => k.keyword)).toEqual(['Ava McEnroe']);
    expect(await answerChecks()).toBe(1);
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

  // Owner report (2026-12-28, a screenshot): German keywords were suggested for an English website. German apart,
  // Tigram apart, Celebrity apart.
  it('keeps German and English, Celebrity and Tigram keywords apart: suggestions only in the website’s language and the chosen type', async () => {
    const websites = await import('@/lib/websites');
    const promi = (await websites.createWebsite({ name: 'Promizeiten', publicUrl: 'https://promi.example', language: 'de', targetCountry: 'Germany', timezone: 'Europe/Berlin' })).id;
    await client.category.create({ data: { websiteId: promi, externalId: 3, name: 'Prominente', slug: 'prominente' } });
    const create = await import('@/lib/tasks/create');
    // Written on the German website: German, even with an English title.
    await create.createArticleTask({ moduleKey: 'celebrity2-writer', keyword: 'Christa Müller', exampleTitle: 'Who is Christa Müller? All about oskar lafontaine spouse', websiteId: promi, idempotencyKey: 'kw:german-1' }, { source: 'SINGLE', enqueue: false });
    // A German sheet (chosen in the form), an English Tigram keyword (worked out), and a sheet with Language and Writer columns.
    await lib.addKeywords({ text: 'Primary Keyword\tSecondary Keywords\tTitle\tRelated Details\nVerona Pooth\tverona pooth alter\tWer ist Verona Pooth? Alles über ihr Leben\tModeratorin', language: 'de' });
    await lib.addKeywords({ text: 'best balcony plants for shade\nhow to repot a cactus' });
    await lib.addKeywords({ text: 'keyword,language,writer\nHeidi Klum Kinder,de,celebrity\nGartenideen für kleine Balkone,de,tigram' });
    await lib.addKeywords({ text: 'Lumo Vant' });
    // What the app could only guess goes to ChatGPT; its answers replace the guesses, “UNSURE” is left to the owner.
    const waiting = await lib.listKeywords({ status: 'checking', limit: 200 });
    expect(waiting.rows.map((r) => r.keyword).sort()).toEqual(['Lumo Vant', 'Verona Pooth', 'best balcony plants for shade', 'how to repot a cactus']);
    expect(waiting.rows.every((r) => r.checking && !r.sure)).toBe(true);
    await answerChecks((k) => (/balcony|cactus/.test(k) ? 'EN | TOPIC' : /Verona/.test(k) ? 'DE | PERSON' : /Lumo/.test(k) ? 'UNSURE | PERSON' : 'EN | PERSON'));
    const all = (await lib.listKeywords({ limit: 200 })).rows;
    const of = (k: string) => all.find((r) => r.keyword === k)!;
    expect(of('Christa Müller')).toMatchObject({ language: 'de', kind: 'PERSON' });
    expect(of('Verona Pooth')).toMatchObject({ language: 'de', kind: 'PERSON' });
    expect(of('best balcony plants for shade')).toMatchObject({ language: 'en', kind: 'GENERAL' });
    expect(of('how to repot a cactus')).toMatchObject({ language: 'en', kind: 'GENERAL' });
    expect(of('Heidi Klum Kinder')).toMatchObject({ language: 'de', kind: 'PERSON' });
    expect(of('Gartenideen für kleine Balkone')).toMatchObject({ language: 'de', kind: 'GENERAL' });
    expect(of('Kolleen Maria Gipson')).toMatchObject({ language: 'en', kind: 'PERSON', sure: true });
    expect(of('Lumo Vant')).toMatchObject({ sure: false, unsure: true, checking: false });
    expect((await lib.listKeywords({ status: 'unsure' })).rows.map((r) => r.keyword)).toEqual(['Lumo Vant']);
    // Never suggested while unsure; the owner's choice makes it sure.
    expect((await lib.suggestKeywords({ websiteId: siteB, count: 500, kind: 'ANY' })).suggestions.map((k) => k.keyword)).not.toContain('Lumo Vant');
    await lib.setKeywordsInfo({ ids: [of('Lumo Vant').id], language: 'en' });
    expect((await lib.suggestKeywords({ websiteId: siteB, count: 500, kind: 'PERSON' })).suggestions.map((k) => k.keyword)).toContain('Lumo Vant');

    // An English website: never a German keyword; Celebrity and Tigram apart.
    const enPeople = await lib.suggestKeywords({ websiteId: siteB, count: 500, kind: 'PERSON' });
    expect(enPeople.language).toBe('en');
    expect(enPeople.suggestions.every((k) => k.language === 'en' && k.kind === 'PERSON')).toBe(true);
    expect(enPeople.suggestions.map((k) => k.keyword)).not.toContain('Christa Müller');
    expect(enPeople.unconfirmed).toBe(0);
    const enTopics = await lib.suggestKeywords({ websiteId: siteB, count: 500, kind: 'GENERAL' });
    expect(enTopics.suggestions.map((k) => k.keyword).sort()).toEqual(['best balcony plants for shade', 'how to repot a cactus']);
    // Owner request 2026-12-29: “Both” with how many Celebrity and how many Tigram. Celebrity first, then Tigram; as
    // many as there are when fewer are unused; the unused ones of each type are counted for the buttons.
    const mixed = await lib.suggestKeywords({ websiteId: siteB, kind: 'ANY', mix: { PERSON: 1, GENERAL: 5 } });
    expect(mixed.byKind).toEqual({ PERSON: enPeople.available, GENERAL: 2 });
    expect(mixed.available).toBe(enPeople.available + 2);
    expect(mixed.mix).toEqual({ PERSON: 1, GENERAL: 5 });
    expect(mixed.suggestions.map((k) => k.kind)).toEqual(['PERSON', 'GENERAL', 'GENERAL']);
    expect(mixed.suggestions.every((k) => k.language === 'en')).toBe(true);
    const twoPeople = await lib.suggestKeywords({ websiteId: siteB, kind: 'ANY', mix: { PERSON: 2, GENERAL: 0 } });
    expect(twoPeople.suggestions.map((k) => k.kind)).toEqual(['PERSON', 'PERSON']);
    // The split is only for “Both”; at least one keyword in total.
    expect((await lib.suggestKeywords({ websiteId: siteB, count: 1, kind: 'GENERAL', mix: { PERSON: 3, GENERAL: 0 } })).suggestions.map((k) => k.kind)).toEqual(['GENERAL']);
    await expect(lib.suggestKeywords({ websiteId: siteB, kind: 'ANY', mix: { PERSON: 0, GENERAL: 0 } })).rejects.toThrow(/between 1 and 500/);
    // The German website: only German ones (Christa Müller is already written there).
    const dePeople = await lib.suggestKeywords({ websiteId: promi, count: 500, kind: 'PERSON' });
    expect(dePeople.suggestions.map((k) => k.keyword).sort()).toEqual(['Heidi Klum Kinder', 'Verona Pooth']);
    expect((await lib.suggestKeywords({ websiteId: promi, count: 500, kind: 'GENERAL' })).suggestions.map((k) => k.keyword)).toEqual(['Gartenideen für kleine Balkone']);

    // The page's filters, and the owner's correction of what the app worked out.
    expect((await lib.listKeywords({ language: 'de', limit: 200 })).rows.every((r) => r.language === 'de')).toBe(true);
    expect((await lib.listKeywords({ kind: 'GENERAL', limit: 200 })).total).toBe(3);
    expect(await lib.setKeywordsInfo({ ids: [of('how to repot a cactus').id], kind: 'PERSON', language: 'de' })).toEqual({ changed: 1, keptGerman: 0 });
    expect((await lib.listKeywords({ q: 'cactus' })).rows[0]).toMatchObject({ language: 'de', kind: 'PERSON' });

    // Keywords added before languages and types existed get them (from their articles, or from their words).
    await client.keywordEntry.updateMany({ data: { language: null, kind: null } });
    const filled = (await lib.listKeywords({ limit: 200 })).rows;
    expect(filled.find((r) => r.keyword === 'Christa Müller')).toMatchObject({ language: 'de', kind: 'PERSON' });
    expect(filled.find((r) => r.keyword === 'best balcony plants for shade')).toMatchObject({ language: 'en', kind: 'GENERAL' });
    expect(await client.keywordEntry.count({ where: { OR: [{ language: null }, { kind: null }] } })).toBe(0);
    // Their guesses are not suggested until ChatGPT has checked them again.
    expect((await lib.suggestKeywords({ websiteId: siteB, count: 500, kind: 'GENERAL' })).suggestions).toEqual([]);
  });

  it('reads ChatGPT’s check answers and asks again when a check fails or its answer cannot be read', async () => {
    expect(lib.keywordCheckPrompt([{ keyword: 'Ava | McEnroe', title: 'Who is Ava?', relatedDetails: null }])).toMatch(/\n1\. Ava McEnroe \| Who is Ava\? \| $/);
    const parsed = lib.parseKeywordCheck('Here you go:\n1 | EN | PERSON\n2. | de | topic\n**3** | UNSURE | PERSON\nnonsense');
    expect([...parsed]).toEqual([
      [1, { language: 'en', kind: 'PERSON' }],
      [2, { language: 'de', kind: 'GENERAL' }],
      [3, { language: null, kind: 'PERSON' }],
    ]);
    // The checks the previous test left waiting are answered first, so the next prompt is Zora Pell's.
    await answerChecks();
    await lib.addKeywords({ text: 'Zora Pell' });
    const jobs = await import('@/lib/chatgpt/jobs');
    const claim = await jobs.claimChatGPTJob({ installId: 'test', tabId: 'kx' });
    if (!('job' in claim)) throw new Error('no check was asked');
    await jobs.completeChatGPTJob({ jobId: claim.job.id, tabId: 'kx', text: 'Sorry, I cannot help with that.', images: [], conversationUrl: 'https://chatgpt.com/c/11111111-2222-4333-8444-555555555555' });
    // Nothing readable: still a guess, and checked again.
    await lib.listKeywords({});
    expect((await lib.listKeywords({ q: 'zora' })).rows[0]).toMatchObject({ sure: false, checking: true });
    expect(await answerChecks()).toBe(1);
    expect((await lib.listKeywords({ q: 'zora' })).rows[0]).toMatchObject({ sure: true, checking: false, language: 'en', kind: 'PERSON' });
  });

  it('a keyword used on a German website is German, even when its words are English and ChatGPT or the owner said English', async () => {
    // Owner request 2026-12-30: “keywords used on a German website must not show under English, even when they are in English”.
    const promi = (await client.website.findFirstOrThrow({ where: { name: 'Promizeiten' } })).id;
    await lib.addKeywords({ text: "Primary Keyword\tSecondary Keywords\tTitle\tRelated Details\nClayton Halsey\tclayton halsey age\tWho is Clayton Halsey? All about Halsey's father\tHalsey's father" });
    await answerChecks(() => 'EN | PERSON');
    const clayton = () => lib.listKeywords({ q: 'clayton halsey' }).then((l) => l.rows[0]);
    expect(await clayton()).toMatchObject({ language: 'en', sure: true, germanSite: false });
    const englishPeople = () => lib.suggestKeywords({ websiteId: siteB, count: 500, kind: 'PERSON' }).then((s) => s.suggestions.map((k) => k.keyword));
    expect(await englishPeople()).toContain('Clayton Halsey');

    // Written for Promizeiten (and for an English website too): German from now on, wherever it is listed or suggested.
    const create = await import('@/lib/tasks/create');
    await create.createArticleTask({ moduleKey: 'celebrity2-writer', keyword: 'Clayton Halsey', exampleTitle: "Who is Clayton Halsey? All about Halsey's father", websiteId: promi, idempotencyKey: 'kw:german-site-1' }, { source: 'SINGLE', enqueue: false });
    await create.createArticleTask({ moduleKey: 'celebrity2-writer', keyword: 'Clayton Halsey', websiteId: siteA, idempotencyKey: 'kw:german-site-2' }, { source: 'SINGLE', enqueue: false });
    const now = await clayton();
    expect(now).toMatchObject({ language: 'de', sure: true, checking: false, germanSite: true });
    expect(now.usedOn).toEqual([
      { websiteId: siteA, websiteName: 'Pair Magazine', language: 'en' },
      { websiteId: promi, websiteName: 'Promizeiten', language: 'de' },
    ]);
    expect((await lib.listKeywords({ language: 'en', limit: 500 })).rows.map((r) => r.keyword)).not.toContain('Clayton Halsey');
    expect((await lib.listKeywords({ language: 'de', limit: 500 })).rows.map((r) => r.keyword)).toContain('Clayton Halsey');
    expect(await englishPeople()).not.toContain('Clayton Halsey');
    expect((await lib.listKeywords({ language: 'en', limit: 500 })).rows.every((r) => !r.germanSite)).toBe(true);

    // Setting it as English keeps it German (and says so); its type can still be changed.
    expect(await lib.setKeywordsInfo({ ids: [now.id], language: 'en' })).toEqual({ changed: 0, keptGerman: 1 });
    expect(await lib.setKeywordsInfo({ ids: [now.id], language: 'en', kind: 'GENERAL' })).toEqual({ changed: 1, keptGerman: 1 });
    expect(await clayton()).toMatchObject({ language: 'de', kind: 'GENERAL', germanSite: true });
    await lib.setKeywordsInfo({ ids: [now.id], kind: 'PERSON' });

    // Even a stored English (an older version, or set by hand in the database) is put right the next time the list loads.
    await client.keywordEntry.update({ where: { id: now.id }, data: { language: 'en', languageSource: 'OWNER' } });
    expect(await clayton()).toMatchObject({ language: 'de', germanSite: true });
    // Its article on the German website cancelled: no longer used there, so it is not forced to German any more.
    await client.articleTask.updateMany({ where: { websiteId: promi, keyword: 'Clayton Halsey' }, data: { status: 'CANCELLED' } });
    expect(await clayton()).toMatchObject({ language: 'de', germanSite: false });
  });

  it('puts suggestions into a keyword box in the owner’s format, or keeps a box’s own simple format', async () => {
    const { addToKeywordBox, keywordsInBox } = await import('@/components/suggest-keywords');
    const { parseImport } = await import('@/lib/campaigns/parse');
    const entry = { language: 'en' as const, kind: 'PERSON' as const, sure: true, checking: false, unsure: false, id: '1', keyword: 'Garrett Reid', secondaryKeywords: ['garrett reid death', 'andy reid son'], title: "Who is Garrett Reid? All about Andy Reid's son", relatedDetails: "Andy Reid's son", source: 'MANUAL' as const, createdAt: '', usedOn: [], germanSite: false };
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
