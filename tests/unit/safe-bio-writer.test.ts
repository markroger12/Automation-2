import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { load } from 'cheerio';
import { setupTestDb } from '../helpers/test-db';
import { makeDriver } from '../helpers/drive';
import { cannedAnswer } from '../helpers/fake-answers';
import { applySafeGates, NO_FACTS_STOP, noWebSearch, parseDossier, titleOverpromises, unreliableSource, type Dossier } from '@/modules/safe-bio-writer/dossier';
import { factCheckRewrote, parseSafeArticle, splitFactCheck } from '@/modules/safe-bio-writer/parsers';

/**
 * Owner request 2026-12-20 (after the research reports on Google's 2025–2026 updates): a Safe Bio Writer that
 * researches first with sources, stops for children, private people, thin subjects and people already on another of
 * the owner's websites, writes only from the checked facts, and fact-checks the article in a new chat.
 */

// Source links are checked as for any article; no real network in unit tests.
vi.mock('@/lib/links/net', async (orig) => {
  const real = await orig<typeof import('@/lib/links/net')>();
  return {
    ...real,
    safeFetch: async (url: string) => ({ url, finalUrl: url, status: 200, contentType: 'text/html; charset=utf-8', body: `<html><head><title>Lyssa Rae Brittain profile</title></head><body><h1>Lyssa Rae Brittain</h1><p>Lyssa Rae Brittain, daughter of Duane Chapman, spoke about her family.</p></body></html>`, buffer: Buffer.alloc(0), redirects: [] }),
  };
});

const fact = (f: string, type: string, url: string, extra: Record<string, unknown> = {}) => ({ fact: f, type, source_url: url, outlet: new URL(url).hostname, date: '2019', source_type: 'entertainment outlet', confirmations: 1, ...extra });

/** A research answer as ChatGPT gives it: one ```json block (smart quotes and a trailing comma included). */
function researchAnswer(over: Record<string, unknown> = {}): string {
  const base = {
    person: { name: 'Lyssa Rae Brittain', known_as: 'Lyssa Chapman', relation: 'daughter of Duane “Dog” Chapman', status: 'public relative', status_reason: 'appeared on the TV show Dog the Bounty Hunter and wrote a memoir' },
    identity_confirmed: true,
    facts: [
      fact('She appeared on the A&E series Dog the Bounty Hunter.', 'appearance', 'https://www.people.com/lyssa-chapman-dog-the-bounty-hunter'),
      fact('She published the memoir “Walking Through Fire” in 2016.', 'career', 'https://www.foxnews.com/entertainment/lyssa-chapman-memoir'),
      fact('She is the daughter of Duane Chapman and Lyssa Rae Greene.', 'family', 'https://www.parade.com/dog-the-bounty-hunter-kids', { confirmations: 2 }),
      fact('She was born on 12 June 1987.', 'birth', 'https://www.thelist.com/dog-chapman-children'),
      fact('“I grew up in front of the cameras,” she told Fox News in 2016.', 'quote', 'https://www.foxnews.com/entertainment/lyssa-chapman-memoir', { source_type: 'interview' }),
      fact('Her estimated net worth is $1 million.', 'money', 'https://www.celebritynetworth.com/richest-celebrities/lyssa-chapman-net-worth/'),
      fact('She married in 2019.', 'family', 'https://www.marriedbiography.com/lyssa-chapman/'),
    ],
    not_documented: ['exact birthplace'],
    conflicts: [],
    errors_elsewhere: [{ claim: 'Many bio sites list a 2011 wedding', where: 'bio sites' }],
    news_hook: { text: 'She spoke about her father’s health in 2026.', date: '2026-03', source_url: 'https://www.people.com/lyssa-chapman-2026' },
    unique_facts: ['Her memoir title and year', 'Her own words on growing up on TV'],
    privacy_flags: [],
    verdict: 'WRITE',
    verdict_reason: 'enough sourced public material',
    ...over,
  };
  // Typographic quotes inside the text (“Dog”) and a trailing comma, as ChatGPT writes them.
  return `I searched the web and opened these pages.\n\n\`\`\`json\n${JSON.stringify(base, null, 1).replace(/\n}$/, ',\n}')}\n\`\`\``;
}

describe('the research fact sheet and the safety rules (code, not ChatGPT, decides)', () => {
  it('reads the JSON block with typographic quotes in its text and a trailing comma', () => {
    const d = parseDossier(researchAnswer())!;
    expect(d).toMatchObject({ name: 'Lyssa Rae Brittain', status: 'public-relative', identityConfirmed: true, verdict: 'WRITE' });
    expect(d.facts).toHaveLength(7);
    expect(parseDossier('No JSON here, sorry.')).toBeNull();
  });

  it('never takes a bio, net-worth, fan or forum site as a source', () => {
    expect(unreliableSource('https://www.celebritynetworth.com/x')).toMatch(/net-worth/);
    expect(unreliableSource('https://marriedbiography.com/x')).toMatch(/bio\/net-worth/);
    expect(unreliableSource('https://www.reddit.com/r/x')).toMatch(/forum/);
    expect(unreliableSource('https://dogthebountyhunter.fandom.com/wiki/Lyssa')).toMatch(/forum or fan/);
    expect(unreliableSource('not a url')).toMatch(/no real source address/);
    for (const ok of ['https://www.people.com/a', 'https://www.instagram.com/p/abc', 'https://www.legacy.com/obituaries/x', 'https://en.wikipedia.org/wiki/Duane_Chapman']) expect(unreliableSource(ok), ok).toBeNull();
  });

  it('keeps only reliably sourced facts: no farm sources, money only for public figures, birth/family/death needs two sources or a primary one', () => {
    const g = applySafeGates(parseDossier(researchAnswer())!);
    expect(g.stops).toEqual([]);
    expect(g.usable.map((f) => f.type)).toEqual(['appearance', 'career', 'family', 'quote']);
    expect(g.rejected.map((r) => r.reason)).toEqual([
      expect.stringMatching(/second source or a primary one/), // the single-source birth date
      expect.stringMatching(/net-worth/), // celebritynetworth.com
      expect.stringMatching(/bio\/net-worth/), // marriedbiography.com
    ]);
    expect(g.sources).toEqual(['people.com', 'foxnews.com', 'parade.com']);
    // An obituary or an interview is a primary source: one is enough.
    const withObit = applySafeGates(parseDossier(researchAnswer({ facts: [...JSON.parse(JSON.stringify(parseDossierRaw().facts)), fact('Her mother died in 2001.', 'death', 'https://www.legacy.com/obituaries/greene', { source_type: 'obituary' })] }))!);
    expect(withObit.usable.some((f) => f.type === 'death')).toBe(true);
  });

  it('stops before writing for a child (never), a private person, an unconfirmed identity, a thin subject, SHORT/SKIP and nothing new', () => {
    const stopsFor = (over: Partial<Record<string, unknown>>) => applySafeGates(parseDossier(researchAnswer(over))!);
    const child = stopsFor({ person: { name: 'Owen Bakula', status: 'minor', relation: 'son' } });
    expect(child.minor).toBe(true);
    expect(child.stops[0]).toMatch(/is a child \(under 18\)/);
    expect(stopsFor({ person: { name: 'Martie Allen', status: 'private person', status_reason: 'never spoke publicly' } }).stops.join(' ')).toMatch(/private person \(never spoke publicly\)/);
    expect(stopsFor({ identity_confirmed: false }).stops.join(' ')).toMatch(/do not clearly confirm who this is/);
    expect(stopsFor({ verdict: 'SHORT' }).stops.join(' ')).toMatch(/SHORT — enough only for a short page/);
    expect(stopsFor({ verdict: 'SKIP', verdict_reason: 'no reliable sources' }).stops.join(' ')).toMatch(/SKIP — no reliable sources/);
    expect(stopsFor({ unique_facts: [] }).stops.join(' ')).toMatch(/Nothing new/);
    const thin = stopsFor({ facts: [fact('She appeared on TV.', 'appearance', 'https://www.people.com/a'), fact('She wrote a memoir.', 'career', 'https://www.people.com/b')] });
    expect(thin.stops.join(' ')).toMatch(/Only 1 reliable source website\(s\) \(at least 3 needed\)/);
  });

  it('owner report 2026-12-29: notices research done without a web search, never a real search that found little', () => {
    const check = (over: Record<string, unknown>) => {
      const text = researchAnswer(over);
      return noWebSearch(parseDossier(text)!, text);
    };
    // The owner's answer (Tashera Simmons): no facts, SKIP because the searches “were not completed”.
    const owners = check({
      facts: [],
      identity_confirmed: false,
      news_hook: null,
      unique_facts: [],
      verdict: 'SKIP',
      verdict_reason: 'Temporary editorial hold because the required six web searches and original source-page verification were not completed.',
    });
    expect(owners).toMatch(/^ChatGPT said it did not search the web \(“.*six web searches and original source-page verification were not completed/);
    expect(check({ searches_run: 0 })).toBe('ChatGPT said it ran no web search for this answer.');
    expect(check({ facts: [], news_hook: null, verdict_reason: 'I cannot browse the web in this chat' })).toMatch(/did not search the web/);
    expect(check({ facts: [], news_hook: null })).toMatch(/no source page at all/);
    // It searched: a normal answer, a search that found nothing reliable, a page it could not open among many sources.
    expect(check({})).toBeNull();
    expect(check({ searches_run: '7', facts: [], news_hook: null, verdict: 'SKIP', verdict_reason: 'no reliable source about this person' })).toBeNull();
    expect(check({ searches_run: 8, verdict_reason: 'I could not browse two paywalled pages; the rest is sourced' })).toBeNull();
    expect(parseDossier(researchAnswer({ searches_run: '6' }))!.searchesRun).toBe(6);
    expect(parseDossier(researchAnswer())!.searchesRun).toBeNull();
  });

  it('a fact sheet without one sourced fact is the first stop, and marked as nothing to write from', () => {
    const g = applySafeGates(parseDossier(researchAnswer({ searches_run: 6, facts: [fact('Her birthday is listed as 1 May.', 'birth', 'https://www.famousbirthdays.com/people/x.html')] }))!);
    expect(g.empty).toBe(true);
    expect(g.stops[0]).toBe(NO_FACTS_STOP);
    expect(applySafeGates(parseDossier(researchAnswer())!).empty).toBe(false);
  });

  it('drops a title that promises a fact the research did not confirm', () => {
    const usable = applySafeGates(parseDossier(researchAnswer())!).usable;
    expect(titleOverpromises('Lyssa Chapman Net Worth: How Rich Is She?', usable)).toBe('net worth');
    expect(titleOverpromises('Lyssa Chapman Age: How Old Is Dog’s Daughter?', usable)).toBe('age');
    expect(titleOverpromises('Lyssa Chapman: Her Memoir and Life After Reality TV', usable)).toBeNull();
    expect(titleOverpromises('Lyssa Chapman and Her Parents', usable)).toBeNull();
  });
});

function parseDossierRaw(): { facts: unknown[] } {
  return JSON.parse(/```json\n([\s\S]*?)\n```/.exec(researchAnswer())![1].replace(/,\s*([}\]])/g, '$1'));
}

const ARTICLE = `SEO Title: Lyssa Chapman: Dog the Bounty Hunter's Daughter
Meta Description: Lyssa Chapman grew up on Dog the Bounty Hunter, wrote the 2016 memoir Walking Through Fire and spoke about her family in 2026.
URL Slug: lyssa-chapman

# Lyssa Rae Brittain: Growing Up on Reality TV

Lyssa Rae Brittain, known as Lyssa Chapman, is the daughter of Duane "Dog" Chapman and Lyssa Rae Greene, and appeared on the A&E series Dog the Bounty Hunter.

## Life on Dog the Bounty Hunter

She appeared on the series with her father and siblings. "I grew up in front of the cameras," she told Fox News in 2016. She was born on 12 June 1987 in Alaska.

## Her Memoir

In 2016 she published the memoir Walking Through Fire, about her childhood and her family. Many bio sites list a 2011 wedding, but no reliable source supports it.

## Frequently Asked Questions

### Who are Lyssa Chapman's parents?

Duane "Dog" Chapman and Lyssa Rae Greene, according to Parade.

## Sources

- [People – Lyssa Chapman on Dog the Bounty Hunter (2019)](https://www.people.com/lyssa-chapman-dog-the-bounty-hunter)
- [Fox News – Lyssa Chapman's memoir (2016)](https://www.foxnews.com/entertainment/lyssa-chapman-memoir)
- [Parade – Dog the Bounty Hunter's kids (2023)](https://www.parade.com/dog-the-bounty-hunter-kids)`;

/** The fact check removes the unsupported birth sentence, keeps the rest as written, and reports one open birth claim. */
const CHECKED = `${ARTICLE.replace(' She was born on 12 June 1987 in Alaska.', '')}

\`\`\`json
{"removed": ["She was born on 12 June 1987 in Alaska."], "corrected": [], "unresolved": [{"sentence": "She appeared on the series with her father and siblings.", "problem": "unsupported", "type": "family"}]}
\`\`\``;

describe('the article and the fact check', () => {
  it('reads an article with an optional table, up to 3 FAQs and its sources; more FAQs is a warning, not a failure', () => {
    const p = parseSafeArticle(ARTICLE, 'en', 'Lyssa Rae Brittain: Growing Up on Reality TV');
    expect(p.problems).toEqual([]);
    expect(p).toMatchObject({ seoTitle: "Lyssa Chapman: Dog the Bounty Hunter's Daughter", slug: 'lyssa-chapman', sources: 3, bioRows: [] });
    expect(p.faqs).toHaveLength(1);
    const many = parseSafeArticle(ARTICLE.replace('## Sources', Array.from({ length: 3 }, (_, i) => `### Question ${i + 2}?\n\nAnswer ${i + 2}, according to People.`).join('\n\n') + '\n\n## Sources'), 'en');
    expect(many.faqs).toHaveLength(4);
    expect(many.warnings.join(' ')).toMatch(/4 FAQs \(the Safe Bio Writer allows at most 3/);
  });

  it('the fact check may only remove or correct: a rewrite or a longer version is refused', () => {
    const { article, report } = splitFactCheck(CHECKED);
    expect(report).toMatchObject({ removed: ['She was born on 12 June 1987 in Alaska.'], unresolved: [{ type: 'family', problem: 'unsupported' }] });
    const before = parseSafeArticle(ARTICLE, 'en').html;
    expect(factCheckRewrote(before, parseSafeArticle(article, 'en').html)).toBeNull();
    const longer = parseSafeArticle(`${ARTICLE}\n\nShe also loves hiking in the mountains of Alaska with her many friends and her large family every single summer, people say.`.repeat(3), 'en').html;
    expect(factCheckRewrote(before, longer)).toMatch(/longer/);
    const rewritten = parseSafeArticle(
      ARTICLE.replace(
        /She appeared[\s\S]*?supports it\./,
        'Viewers watched her grow up across many seasons of the family show. Her father often praised her strength in public interviews over the years.\n\n## Her Memoir\n\nShe later moved away from television and focused on writing. Readers found her story honest and moving in many ways. Critics called the book a brave account of a complicated family.',
      ),
      'en',
    ).html;
    expect(factCheckRewrote(before, rewritten)).toMatch(/sentences are new/);
  });

  // Owner report (2026-12-22): “The fact check had no report (the JSON block at the end)” on many articles. ChatGPT's
  // code block has a header (“json”, “Copy code”) that the scripts up to 3.5.11 read into the block.
  it('reads the report however the code block arrives: with its header read in, in German, without a code block, or with the article in a block', () => {
    const report = '{"removed": ["She was born on 12 June 1987 in Alaska."], "corrected": [], "unresolved": []}';
    const checked = ARTICLE.replace(' She was born on 12 June 1987 in Alaska.', '');
    const before = parseSafeArticle(ARTICLE, 'en').html;
    const answers = {
      'old scripts: header in the block': `${checked}\n\n\`\`\`\njsonCopy code${report}\n\`\`\``,
      'German ChatGPT: header in the block': `${checked}\n\n\`\`\`\njsonCode kopieren${report}\n\`\`\``,
      'scripts 3.5.12: a clean block': `${checked}\n\n\`\`\`json\n${report}\n\`\`\``,
      'no code block, header lines left': `${checked}\n\njson\n\nCopy code\n\n${report}`,
      'JSON as text, a sentence after it': `${checked}\n\n${report}\n\nLet me know if you need anything else.`,
      'the article in a markdown block': `\`\`\`markdown\n${checked}\n\`\`\`\n\n\`\`\`json\n${report}\n\`\`\``,
    };
    for (const [how, answer] of Object.entries(answers)) {
      const { article, report: r } = splitFactCheck(answer);
      expect(r, how).toEqual({ removed: ['She was born on 12 June 1987 in Alaska.'], corrected: [], unresolved: [] });
      expect(article, how).not.toMatch(/Copy code|kopieren|```|"removed"/);
      const parsed = parseSafeArticle(article, 'en', 'Lyssa Rae Brittain: Growing Up on Reality TV');
      expect(parsed.problems, how).toEqual([]);
      expect(parsed.seoTitle, how).toBe("Lyssa Chapman: Dog the Bounty Hunter's Daughter");
      expect(factCheckRewrote(before, parsed.html), how).toBeNull();
    }
    // No report at all: still refused (a fresh prompt is sent).
    expect(splitFactCheck(checked).report).toBeNull();
  });

  it('reads the research fact sheet with the code block header read in, and with braces in the text before it', () => {
    const block = /```json\n([\s\S]*?)\n```/.exec(researchAnswer())![1];
    for (const answer of [`I searched the web.\n\n\`\`\`\njsonCopy code${block}\n\`\`\``, `I searched for {the name} and opened these pages.\n\n\`\`\`json\n${block}\n\`\`\``, `I searched for {the name}.\n\n${block}`]) {
      const d = parseDossier(answer);
      expect(d?.name).toBe('Lyssa Rae Brittain');
      expect(d?.facts).toHaveLength(7);
      expect(d?.verdict).toBe('WRITE');
    }
  });
});

let client: PrismaClient;
let siteEn: string;
let siteDe: string;

beforeAll(async () => {
  ({ client } = await setupTestDb());
  const { seedAll } = await import('@/lib/seed');
  await seedAll(client);
  const { registerBuiltInPipelines } = await import('@/worker/pipelines');
  registerBuiltInPipelines();
  const websites = await import('@/lib/websites');
  siteEn = (await websites.createWebsite({ name: 'Family Stars', publicUrl: 'https://familystars.example', language: 'en', targetCountry: 'United States', timezone: 'America/New_York' })).id;
  siteDe = (await websites.createWebsite({ name: 'Promi Familien', publicUrl: 'https://promifam.example', language: 'de', targetCountry: 'Germany', timezone: 'Europe/Berlin' })).id;
  await client.category.createMany({
    data: [
      { websiteId: siteEn, externalId: 3, name: 'Celebrity', slug: 'celebrity' },
      { websiteId: siteDe, externalId: 5, name: 'Prominente', slug: 'prominente' },
    ],
  });
  // Not real WordPress installs: the article runs completely and waits at the WordPress draft step.
  await client.browserProfile.updateMany({ data: { sessionState: 'LOGIN_REQUIRED' } });
});

const TITLES = `1. Lyssa Chapman Net Worth: How Rich Is Dog's Daughter?
2. Lyssa Rae Brittain: Growing Up on Reality TV
3. Lyssa Chapman's Memoir and Life After the Show

Recommended Title: Lyssa Chapman Net Worth: How Rich Is Dog's Daughter?`;

function scripted(research: string, newChats: Record<string, boolean>) {
  const answers = (stageKey: string, prompt: string, language: 'en' | 'de', keyword: string) => {
    if (stageKey === 'RESEARCH_DOSSIER') return research;
    if (stageKey === 'TITLES') return TITLES;
    if (stageKey === 'ARTICLE') return ARTICLE;
    if (stageKey === 'FACT_CHECK') return CHECKED;
    return cannedAnswer(stageKey, prompt, language, keyword);
  };
  return makeDriver(client, answers, { onClaim: (p) => void (newChats[p.stageKey] = Boolean(p.newChat)) });
}

describe('Safe Bio Writer end to end (scripted ChatGPT)', () => {
  it('research → titles (the net-worth title dropped) → article from the fact sheet → fact check in a new chat; an open family claim blocks publishing', async () => {
    const newChats: Record<string, boolean> = {};
    const { drive } = scripted(researchAnswer(), newChats);
    const create = await import('@/lib/tasks/create');
    const { task } = await create.createArticleTask({ moduleKey: 'safe-bio-writer', keyword: 'Lyssa Rae Brittain', websiteId: siteEn, idempotencyKey: 'safe:e2e-1' }, { source: 'SINGLE' });
    expect(task.categoryName).toBe('Celebrity');
    const final = await drive(task.id);
    expect(final.status).toBe('LOGIN_REQUIRED');
    const responses = await client.chatGPTResponse.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' } });
    // No photo search: only licensed photos (Wikimedia Commons) or uploads.
    expect(responses.map((r) => r.stageKey)).toEqual(['RESEARCH_DOSSIER', 'TITLES', 'ARTICLE', 'FACT_CHECK']);
    expect(newChats.FACT_CHECK).toBe(true);
    const [research, titles, article, check] = responses.map((r) => r.renderedPrompt);
    expect(research).toContain('Readers search for "Lyssa Rae Brittain".');
    expect(research).toContain('This step is RESEARCH ONLY.');
    expect(research).toMatch(/Write in English for readers in the United States\.$/);
    expect(research).not.toMatch(/SEO brief|\{\{/);
    // Later prompts get only the checked facts: no net worth, no single-source birth date, no bio-farm wedding.
    for (const p of [titles, article, check]) {
      expect(p).toContain('She published the memoir');
      expect(p).not.toContain('$1 million');
      expect(p).not.toContain('marriedbiography');
    }
    expect(article).toContain('Write the article "Lyssa Rae Brittain: Growing Up on Reality TV"');
    expect(article).not.toMatch(/\d+\s*(?:–|-)\s*\d+\s*(?:times|mentions)|exactly 5|People Also Ask/i);
    expect(check).toContain('ARTICLE:\nSEO Title: Lyssa Chapman');

    const t = await client.articleTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(t.selectedTitle).toBe('Lyssa Rae Brittain: Growing Up on Reality TV');
    expect(JSON.parse(t.titleOptions)).not.toContain("Lyssa Chapman Net Worth: How Rich Is Dog's Daughter?");
    expect(t.researchNotes).toMatch(/Left out \(3\):/);
    expect(t.researchNotes).toMatch(/celebritynetworth\.com is a bio\/net-worth site/);
    const $ = load(`<body>${t.assembledHtml}</body>`);
    expect($.text()).not.toContain('12 June 1987');
    expect($('h2').toArray().map((e) => $(e).text())).toContain('Sources');
    // The quality gate: the open family claim keeps the draft from being published automatically.
    const gate = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'QUALITY_GATE' } })).outputJson ?? '{}');
    expect(gate.hardStops.map((h: { code: string; message: string }) => `${h.code}: ${h.message}`)).toContain('FACT_CHECK: Unverified family claim (unsupported): “She appeared on the series with her father and siblings.”');
    expect(JSON.parse(t.options).publishBlocked.join(' ')).toMatch(/Unverified family claim/);
    // No FAQ count and no keyword-count target in the SEO check.
    const seo = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'SEO_CHECK' } })).outputJson ?? '{}');
    expect(seo.checks.find((c: { id: string }) => c.id === 'faq-count')).toBeUndefined();
    expect(seo.checks.find((c: { id: string }) => c.id === 'keyword-occurrences').label).toMatch(/about 3–/);
  });

  it('a child is never written, even when the owner approves', async () => {
    const { drive } = scripted(researchAnswer({ person: { name: 'Owen Bakula', status: 'minor', relation: 'son of Scott Bakula' } }), {});
    const create = await import('@/lib/tasks/create');
    const { task } = await create.createArticleTask({ moduleKey: 'safe-bio-writer', keyword: 'Owen Bakula', websiteId: siteEn, idempotencyKey: 'safe:minor' }, { source: 'SINGLE' });
    const final = await drive(task.id);
    expect(final.status).toBe('NEEDS_REVIEW');
    expect(final.message).toMatch(/is a child \(under 18\)/);
    expect(final.nextAction).toMatch(/never writes about children/);
    const actions = await import('@/lib/tasks/actions');
    await expect(actions.overrideQuality(task.id, { reason: 'I want it anyway' })).rejects.toThrow(/never writes about children/);
    expect((await client.chatGPTResponse.findMany({ where: { taskId: task.id } })).map((r) => r.stageKey)).toEqual(['RESEARCH_DOSSIER']);
  });

  it('a thin subject stops before writing; “Approve despite review reasons” with a reason writes it anyway, and the reason is noted', async () => {
    const thin = researchAnswer({ facts: [fact('She appeared on TV.', 'appearance', 'https://www.people.com/a'), fact('She wrote a memoir.', 'career', 'https://www.foxnews.com/b')] });
    const { drive } = scripted(thin, {});
    const create = await import('@/lib/tasks/create');
    const { task } = await create.createArticleTask({ moduleKey: 'safe-bio-writer', keyword: 'Amber Najm', websiteId: siteEn, idempotencyKey: 'safe:thin' }, { source: 'SINGLE' });
    let final = await drive(task.id);
    expect(final.status).toBe('NEEDS_REVIEW');
    expect(JSON.parse(final.reviewReasons).join(' ')).toMatch(/Safe Bio Writer: Only 2 reliable source website\(s\)/);
    const actions = await import('@/lib/tasks/actions');
    await actions.overrideQuality(task.id, { reason: 'I have an interview with her coming' });
    final = await drive(task.id);
    expect(final.status).toBe('LOGIN_REQUIRED');
    const opts = JSON.parse((await client.articleTask.findUniqueOrThrow({ where: { id: task.id } })).options);
    expect(opts.safeOverrides).toEqual({ research: 'I have an interview with her coming' });
    // Not a general quality override: the fact check's publish block still applies.
    expect(opts.qualityOverride).toBeUndefined();
    expect(opts.publishBlocked.join(' ')).toMatch(/Unverified family claim/);
    // The research was not asked again.
    expect((await client.chatGPTResponse.findMany({ where: { taskId: task.id, stageKey: 'RESEARCH_DOSSIER' } })).length).toBe(1);
    const gate = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'QUALITY_GATE' } })).outputJson ?? '{}');
    expect(gate.warnings.map((w: { message: string }) => w.message).join(' ')).toMatch(/Written anyway by the owner \(I have an interview with her coming\)/);
  });

  /** ChatGPT's research answers in turn (the last one repeats); what each research job asked of the tab. */
  function researchInTurn(answers: string[]) {
    const claims: { newChat: boolean; webSearch: boolean }[] = [];
    const titles: { newChat: boolean }[] = [];
    let n = 0;
    const { drive } = makeDriver(
      client,
      (stageKey, prompt, language, keyword) => {
        if (stageKey === 'RESEARCH_DOSSIER') return answers[Math.min(n++, answers.length - 1)];
        if (stageKey === 'TITLES') return TITLES;
        if (stageKey === 'ARTICLE') return ARTICLE;
        if (stageKey === 'FACT_CHECK') return CHECKED;
        return cannedAnswer(stageKey, prompt, language, keyword);
      },
      {
        onClaim: (p) => {
          if (p.stageKey === 'RESEARCH_DOSSIER') claims.push({ newChat: p.newChat, webSearch: Boolean(p.webSearch) });
          if (p.stageKey === 'TITLES') titles.push({ newChat: p.newChat });
        },
      },
    );
    return { drive, claims, titles, set: (next: string[]) => void ((answers = next), (n = 0)) };
  }
  const NO_SEARCH = researchAnswer({ facts: [], identity_confirmed: false, news_hook: null, unique_facts: [], verdict: 'SKIP', verdict_reason: 'Temporary editorial hold because the required six web searches and original source-page verification were not completed.' });

  it('owner report 2026-12-29: ChatGPT did not search → asked again by itself in a new chat; the article goes on once it searches', async () => {
    const r = researchInTurn([NO_SEARCH, researchAnswer({ searches_run: 9 })]);
    const create = await import('@/lib/tasks/create');
    const { task } = await create.createArticleTask({ moduleKey: 'safe-bio-writer', keyword: 'Tashera Simmons', websiteId: siteEn, idempotencyKey: 'safe:no-search-1' }, { source: 'SINGLE' });
    const final = await r.drive(task.id);
    expect(final.status).toBe('LOGIN_REQUIRED');
    // Every research prompt opened a new chat, sent as it is: no Web search tool chosen (owner request 2026-12-31,
    // “just send the prompt”). The titles started a new chat of their own, and the article followed there.
    expect(r.claims).toEqual([
      { newChat: true, webSearch: false },
      { newChat: true, webSearch: false },
    ]);
    expect(r.titles).toEqual([{ newChat: true }]);
    const later = await client.chatGPTResponse.findMany({ where: { taskId: task.id, stageKey: { in: ['TITLES', 'ARTICLE'] } } });
    expect(later.map((x) => x.renderedPrompt.includes('"facts"')).every(Boolean)).toBe(true);
    const research = await client.chatGPTResponse.findMany({ where: { taskId: task.id, stageKey: 'RESEARCH_DOSSIER' }, orderBy: { createdAt: 'asc' } });
    expect(research.map((x) => x.status)).toEqual(['REJECTED', 'COMPLETED']);
    expect(research[0].error).toMatch(/^No web search: ChatGPT said it did not search the web/);
    expect(research[0].renderedPrompt).toContain('Use your web search tool now');
    expect(research[0].renderedPrompt).toContain('"searches_run": 0');
    // No research stop for the owner to decide on.
    expect((JSON.parse(final.reviewReasons) as string[]).filter((x) => x.startsWith('Safe Bio Writer:'))).toEqual([]);
  });

  it('ChatGPT never searches: after the retries the article stops and says ChatGPT answered from memory; Retry researches again', async () => {
    const r = researchInTurn([NO_SEARCH]);
    const create = await import('@/lib/tasks/create');
    const { task } = await create.createArticleTask({ moduleKey: 'safe-bio-writer', keyword: 'Kelis Rogers Mother', websiteId: siteEn, idempotencyKey: 'safe:no-search-2' }, { source: 'SINGLE' });
    let final = await r.drive(task.id);
    expect(final.status).toBe('FAILED');
    expect(final.message).toMatch(/^ChatGPT did not search the web for this person \(3 tries, each in a new chat\)\. ChatGPT said/);
    expect(final.nextAction).toMatch(/^ChatGPT answered from memory without searching the web.*Press Retry to send the research again, or cancel this article/);
    expect(final.nextAction).not.toMatch(/Web search/);
    expect(r.claims).toHaveLength(3);
    expect(r.claims.every((c) => c.newChat && !c.webSearch)).toBe(true);
    r.set([researchAnswer({ searches_run: 6 })]);
    const lifecycle = await import('@/lib/tasks/lifecycle');
    await lifecycle.retryTask(task.id);
    final = await r.drive(task.id);
    expect(final.status).toBe('LOGIN_REQUIRED');
    expect(r.claims).toHaveLength(4);
  });

  it('a research with no sourced fact is never written, also with the owner’s approval (Fred Levy); Retry researches again instead of reading the same answer', async () => {
    const empty = researchAnswer({ searches_run: 6, facts: [], news_hook: null, verdict: 'SKIP', verdict_reason: 'no reliable source names him' });
    const r = researchInTurn([empty]);
    const create = await import('@/lib/tasks/create');
    const { task } = await create.createArticleTask({ moduleKey: 'safe-bio-writer', keyword: 'Fred Levy', websiteId: siteEn, idempotencyKey: 'safe:empty' }, { source: 'SINGLE' });
    let final = await r.drive(task.id);
    expect(final.status).toBe('NEEDS_REVIEW');
    expect(final.message).toContain(`Not written: ${NO_FACTS_STOP}`);
    expect(final.nextAction).toMatch(/^Press Retry to research again/);
    const actions = await import('@/lib/tasks/actions');
    await expect(actions.overrideQuality(task.id, { reason: 'Write it anyway' })).rejects.toThrow(/nothing to write the article from/);
    expect(await client.chatGPTResponse.count({ where: { taskId: task.id, stageKey: 'ARTICLE' } })).toBe(0);
    // Retry: a new research (the earlier answer is kept as history), not the same answer read again. An article that
    // stopped before this change has its research chat saved as the article's chat: the writing starts a new chat.
    await client.articleTask.update({ where: { id: task.id }, data: { conversationUrl: 'https://chatgpt.com/c/99999999-2222-4333-8444-555555555555' } });
    r.set([researchAnswer({ searches_run: 6 })]);
    const lifecycle = await import('@/lib/tasks/lifecycle');
    await lifecycle.retryTask(task.id);
    final = await r.drive(task.id);
    expect(final.status).toBe('LOGIN_REQUIRED');
    const research = await client.chatGPTResponse.findMany({ where: { taskId: task.id, stageKey: 'RESEARCH_DOSSIER' }, orderBy: { createdAt: 'asc' } });
    expect(research.map((x) => x.status)).toEqual(['SUPERSEDED', 'COMPLETED']);
    expect(r.titles).toEqual([{ newChat: true }]);
  });

  it('the research prompt as shipped before (v1) is upgraded; an edited one is kept', async () => {
    const { SAFE_RESEARCH_PROMPT } = await import('@/modules/safe-bio-writer/prompts');
    const { findPromptDefault } = await import('@/modules/prompt-defaults');
    const { promptHash, seedPrompt } = await import('@/lib/prompts/seed');
    const def = findPromptDefault('safe-bio-writer', 'RESEARCH_DOSSIER')!;
    // v1: “Search the web now…”, without the searches_run field.
    const v1 = SAFE_RESEARCH_PROMPT.replace(
      /1\. Use your web search tool now and run at least 6 different searches: (.*?) Never rely on one query\. Open the pages you cite\.\n {3}If you cannot search[^\n]*/,
      '1. Search the web now, with at least 6 different queries: $1 Never rely on one query.',
    )
      .replace(' "verdict_reason": "",\n "searches_run": 0\n}', ' "verdict_reason": ""\n}')
      .replace(' "searches_run" = how many web searches you actually ran for this answer.', '');
    expect(def.version).toBe(2);
    expect(def.previousHashes).toContain(promptHash(v1));
    const where = { moduleKey_stageKey: { moduleKey: 'safe-bio-writer', stageKey: 'RESEARCH_DOSSIER' } };
    const before = await client.promptTemplate.findUniqueOrThrow({ where });
    await client.promptTemplate.update({ where, data: { content: v1, defaultVersion: 1, customized: false } });
    expect(await seedPrompt(client, def)).toBe('upgraded');
    expect((await client.promptTemplate.findUniqueOrThrow({ where })).content).toBe(SAFE_RESEARCH_PROMPT);
    await client.promptTemplate.update({ where, data: { content: `${v1}\nMy own line.`, defaultVersion: 1, customized: true } });
    expect(await seedPrompt(client, def)).toBe('kept-customized');
    await client.promptTemplate.update({ where, data: { content: before.content, defaultVersion: before.defaultVersion, customized: before.customized } });
  });

  it('a stop from before this change that names “0 reliable source websites” cannot be written anyway either', async () => {
    const r = researchInTurn([researchAnswer({ searches_run: 6, facts: [], news_hook: null })]);
    const create = await import('@/lib/tasks/create');
    const { task } = await create.createArticleTask({ moduleKey: 'safe-bio-writer', keyword: 'Nadia Old Stop', websiteId: siteEn, idempotencyKey: 'safe:old-stop' }, { source: 'SINGLE' });
    await r.drive(task.id);
    await client.articleStage.updateMany({ where: { taskId: task.id, key: 'RESEARCH_DOSSIER' }, data: { error: 'Not written: Only 0 reliable source website(s) (at least 3 needed): too thin for a useful article.' } });
    const actions = await import('@/lib/tasks/actions');
    await expect(actions.overrideQuality(task.id, { reason: 'Write it anyway' })).rejects.toThrow(/nothing to write the article from/);
  });

  it('one person, one website: the same person on another of your websites stops before any prompt', async () => {
    const { drive } = scripted(researchAnswer(), {});
    const create = await import('@/lib/tasks/create');
    // Lyssa Rae Brittain already has an article on Family Stars (first test).
    const { task } = await create.createArticleTask({ moduleKey: 'safe-bio-writer', keyword: 'Lyssa Rae Brittain', websiteId: siteDe, idempotencyKey: 'safe:one-site' }, { source: 'SINGLE' });
    const final = await drive(task.id);
    expect(final.status).toBe('NEEDS_REVIEW');
    expect(final.message).toMatch(/already has an article on your other website Family Stars/);
    expect(await client.chatGPTResponse.count({ where: { taskId: task.id } })).toBe(0);
    // Owner report (2026-12-20, “evelyn melendez”): approving with a reason writes it anyway on this website.
    const actions = await import('@/lib/tasks/actions');
    await actions.overrideQuality(task.id, { reason: 'Different readers: this is the German site' });
    const after = await drive(task.id);
    expect(after.status).toBe('LOGIN_REQUIRED');
    const opts = JSON.parse((await client.articleTask.findUniqueOrThrow({ where: { id: task.id } })).options);
    expect(opts.safeOverrides).toEqual({ 'one-site': 'Different readers: this is the German site' });
    const oneSite = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'ONE_SITE' } })).outputJson ?? '{}');
    expect(oneSite.warnings[0]).toMatch(/^Written anyway by the owner \(Different readers: this is the German site\)/);
  });
});
