import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { load } from 'cheerio';
import { setupTestDb } from '../helpers/test-db';
import { makeDriver } from '../helpers/drive';
import { cannedAnswer } from '../helpers/fake-answers';
import { parseCelebrityProArticle, researchProblem } from '@/modules/celebrity-pro/parsers';

/**
 * Owner request (2026-12-26): “Celebrity and Celebrity 2 — combine them into 2–4 celebrity writers with different
 * methods. In all of them ChatGPT should not only use what Google says but add its own analysis. Make strong writers”
 * — “make 3”. Celebrity Insight (research → article with analysis), Celebrity Story (timeline → story in chapters) and
 * Celebrity Editor (draft → senior editor's pass), all in the Celebrity 2 format, on the real engine with scripted
 * ChatGPT (no live ChatGPT here). Owner request (2026-12-31): “add one more writer named Cloud” and “one more named
 * sixposts” (celebrity articles, designed by the app): Celebrity Cloud (question cloud → answer-first article) and
 * Celebrity Sixposts (six key things → six numbered sections), in the same frame and format.
 */

// Source links are checked as for any article; no real network in unit tests.
vi.mock('@/lib/links/net', async (orig) => {
  const real = await orig<typeof import('@/lib/links/net')>();
  return {
    ...real,
    safeFetch: async (url: string) => ({ url, finalUrl: url, status: 200, contentType: 'text/html; charset=utf-8', body: `<html><head><title>Andrea Soros Colombel — record</title></head><body><h1>Andrea Soros Colombel</h1><p>Andrea Soros Colombel, philanthropist, daughter of George Soros.</p></body></html>`, buffer: Buffer.alloc(0), redirects: [] }),
  };
});

/** A real Celebrity 2 answer (SEO lines, title, Family Profile table, sections, conclusion, five FAQs). */
const BASE = fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', 'chatgpt', 'celebrity2-andrea-soros.md'), 'utf8');
const TITLE = "Who Is Andrea Soros? All About George Soros' Daughter";
const withSection = (heading: string, text: string) => BASE.replace('## Conclusion', `## ${heading}\n\n${text}\n\n## Conclusion`);
const ANALYSIS_TEXT =
  'Seen together, these choices suggest a deliberate distance from the spotlight her surname attracts. Where her father’s name became shorthand for political giving, her own record points to long, quiet commitments to specific communities. That contrast explains why readers who search for her expecting headlines find foundation reports instead, and it is the clearest reading of the public record.';

const RESEARCH = `Research notes — Andrea Soros

1. Identity: Andrea E. Soros Colombel, daughter of George Soros and Annaliese Witschak (high certainty).
2. Verified facts:
- Founded Trace Foundation in 1993 — Trace Foundation, https://www.trace.org/about (2024)
- Board member of Acumen — Acumen, https://acumen.org/people/andrea-soros-colombel (2023)
- Married to Eric Colombel — The New York Times, https://www.nytimes.com/1999/wedding-andrea-soros (1999)
3. Disputed: net worth figures on bio sites are unsourced.
4. Not publicly known: her exact date of birth.
5. What other pages get wrong: several bio sites call her a hedge fund manager.
6. Angles for analysis: a quiet philanthropic path compared with her father's public profile; a decades-long focus on Tibetan communities.
7. Reader questions: Who is her mother? How old is she? Who is her husband? Does she have children? What is her net worth?`;

const TIMELINE = `Timeline — Andrea Soros
1. Identity: Andrea E. Soros Colombel, daughter of George Soros (high certainty).
2. Timeline:
- 1965 — born in New York — The New York Times, https://www.nytimes.com/1999/wedding-andrea-soros
- 1993 ★ — founds Trace Foundation — https://www.trace.org/about
- 1999 — marries Eric Colombel — https://www.nytimes.com/1999/wedding-andrea-soros
- 2023 — rejoins Acumen's board — https://acumen.org/people/andrea-soros-colombel
3. Key people: George Soros (father), Annaliese Witschak (mother), Eric Colombel (husband).
4. In their own words: none found.
5. Gaps: her childhood is not publicly documented.
6. The arc: from a famous surname to a long, quiet focus on one region and its culture.`;

const QUESTION_CLOUD = `Question cloud — Andrea Soros Colombel

1. Identity: Andrea E. Soros Colombel, daughter of George Soros (high certainty).
2. Search intent: who she is and how she is related to George Soros; "husband" → who she is married to.
3. Question cloud:
Identity and family
- Who is Andrea Soros Colombel? — The daughter of George Soros and a philanthropist. — CONFIRMED — Trace Foundation, https://www.trace.org/about; The New York Times, https://www.nytimes.com/1999/wedding-andrea-soros
- Who is her husband? — Eric Colombel, married in 1999. — SINGLE SOURCE — The New York Times, https://www.nytimes.com/1999/wedding-andrea-soros
- When was she born? — NOT PUBLIC
Work
- What does she do? — Founded Trace Foundation in 1993; board member of Acumen. — CONFIRMED — https://www.trace.org/about; https://acumen.org/people/andrea-soros-colombel
Money and rumors
- Is she a hedge fund manager? — No; bio sites repeat this without a source. — FALSE CLAIM
4. Rumors and wrong claims: net worth figures on bio sites are unsourced.
5. Not public: her exact date of birth.
6. Latest news: rejoined Acumen's board in 2023 — https://acumen.org/people/andrea-soros-colombel
7. Priority: Identity and family, Work, Money and rumors.`;

const SIX_THINGS = `Six key things — Andrea Soros
1. Identity: Andrea E. Soros Colombel, daughter of George Soros (high certainty).
2. Six key things:
1) She founded Trace Foundation in 1993 — https://www.trace.org/about — Why it matters: three decades of one focus.
2) She is George Soros's daughter — https://www.nytimes.com/1999/wedding-andrea-soros — Why it matters: the reason people search.
3) She serves on Acumen's board — https://acumen.org/people/andrea-soros-colombel — Why it matters: impact investing, not politics.
Only three things are reliably documented.
3. Also considered: net worth (unsourced).
4. Not publicly known: her date of birth.
5. Connecting thread: a quiet, long-term philanthropic path away from her father's public profile.`;

function scripted(answers: Record<string, string | string[]>) {
  const used: Record<string, number> = {};
  return makeDriver(client, (stageKey, prompt, language, keyword) => {
    const a = answers[stageKey];
    if (a === undefined) return stageKey === 'TITLES' ? `1. ${TITLE}\n2. Andrea Soros: A Quiet Philanthropist\n3. Andrea Soros and the Soros Family\n\nRecommended Title: ${TITLE}` : cannedAnswer(stageKey, prompt, language, keyword);
    if (!Array.isArray(a)) return a;
    const i = used[stageKey] ?? 0;
    used[stageKey] = i + 1;
    return a[Math.min(i, a.length - 1)];
  });
}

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
  // Not real WordPress installs: each article runs completely and waits at the WordPress draft step.
  await client.browserProfile.updateMany({ data: { sessionState: 'LOGIN_REQUIRED' } });
});

async function run(moduleKey: string, keyword: string, websiteId: string, answers: Record<string, string | string[]>, key: string) {
  const { drive } = scripted(answers);
  const create = await import('@/lib/tasks/create');
  const { task } = await create.createArticleTask({ moduleKey: moduleKey as never, keyword, websiteId, idempotencyKey: key }, { source: 'SINGLE' });
  const final = await drive(task.id);
  const responses = await client.chatGPTResponse.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' } });
  return { task: await client.articleTask.findUniqueOrThrow({ where: { id: task.id } }), final, responses };
}

describe('the celebrity writers with their own analysis (Insight, Story, Editor, Cloud, Sixposts)', () => {
  it('Insight: research notes, then the article from them with analysis; Celebrity category, Family Profile and five FAQs', async () => {
    const article = withSection('Our Analysis: A Philanthropist Who Chose Quiet Work', ANALYSIS_TEXT);
    const { task, final, responses } = await run('celebrity-insight-writer', 'Andrea Soros', siteEn, { RESEARCH, ARTICLE: article }, 'pro:insight');
    expect(final.status).toBe('LOGIN_REQUIRED');
    expect(task.categoryName).toBe('Celebrity');
    // Then the photo search, as in the Celebrity writer.
    expect(responses.map((r) => r.stageKey)).toEqual(['TITLES', 'RESEARCH', 'ARTICLE', 'IMAGES', 'IMAGES']);
    const [titles, research, write] = responses.map((r) => r.renderedPrompt);
    // The Celebrity writer's title step.
    expect(titles).toContain('Recommended Title:');
    expect(research).toContain('Research "Andrea Soros" for an article titled "Who Is Andrea Soros? All About George Soros\' Daughter"');
    expect(research).toContain('This step is RESEARCH ONLY');
    // The article prompt carries the research notes and the analysis rules, in the website's language; nothing unfilled.
    expect(write).toContain('Founded Trace Foundation in 1993');
    expect(write).toContain('"Our Analysis: <a specific angle>"');
    expect(write).toContain('Analysis interprets the facts; it never adds facts.');
    expect(write).toContain('Write in US English for readers in United States');
    for (const p of [research, write]) expect(p).not.toMatch(/\{\{|\}\}/);
    const stage = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'ARTICLE' } })).outputJson ?? '{}');
    expect(stage).toMatchObject({ faqs: 5, analysisSection: 'Our Analysis: A Philanthropist Who Chose Quiet Work' });
    expect(stage.bioRows).toBeGreaterThanOrEqual(10);
    expect(stage.warnings.join(' ')).not.toMatch(/analysis section/);
    // In the article: the analysis section before the conclusion, then the FAQs (ChatGPT's order).
    const $ = load(`<body>${task.assembledHtml}</body>`);
    const h2 = $('h2').toArray().map((e) => $(e).text().trim());
    const at = (re: RegExp) => h2.findIndex((t) => re.test(t));
    expect(at(/^Our Analysis/)).toBeGreaterThan(at(/Family Profile/));
    expect(at(/^Our Analysis/)).toBeLessThan(at(/^Conclusion/));
    expect(at(/^Conclusion/)).toBeLessThan(at(/Frequently Asked Questions/));
    expect($.text()).toContain('Seen together, these choices suggest');
    expect(task.researchNotes).toContain('Angles for analysis');
  });

  it('Story: a timeline, then the life in chapters with “What … Story Tells Us”; a research answer without sources is asked again', async () => {
    const article = withSection("What Andrea's Story Tells Us", ANALYSIS_TEXT);
    const { task, final, responses } = await run('celebrity-story-writer', 'Andrea Soros', siteDe, { TIMELINE: ['I could not find anything about this person.', TIMELINE], ARTICLE: article }, 'pro:story');
    expect(final.status).toBe('LOGIN_REQUIRED');
    // German website: the German celebrity category, and the prompts ask for German.
    expect(task.categoryName).toBe('Prominente');
    expect(responses.filter((r) => r.stageKey !== 'IMAGES').map((r) => `${r.stageKey}:${r.status}`)).toEqual(['TITLES:COMPLETED', 'TIMELINE:REJECTED', 'TIMELINE:COMPLETED', 'ARTICLE:COMPLETED']);
    const write = responses[3].renderedPrompt;
    expect(write).toContain('1993 ★ — founds Trace Foundation');
    expect(write).toContain('Tell the life in 4–6 chapters');
    expect(write).toContain('Write in German for readers in Germany');
    expect(write).toContain('"Familienprofil", "Fazit" and "Häufig gestellte Fragen"');
    const stage = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'ARTICLE' } })).outputJson ?? '{}');
    expect(stage.analysisSection).toBe("What Andrea's Story Tells Us");
  });

  it('Editor: a draft, then the editor’s pass becomes the article; a missing analysis section is a note, not a failure', async () => {
    const draft = BASE;
    const edited = withSection('Our Take', ANALYSIS_TEXT).replace('**Andrea Soros** is an American philanthropist', '**Andrea Soros** is an American philanthropist (edited)');
    // Another keyword: Andrea Soros already has an article on this website (the Insight test).
    const { task, final, responses } = await run('celebrity-editor-writer', 'Andrea Soros Colombel', siteEn, { DRAFT: draft, EDIT: edited }, 'pro:editor');
    expect(final.status).toBe('LOGIN_REQUIRED');
    expect(responses.filter((r) => r.stageKey !== 'IMAGES').map((r) => r.stageKey)).toEqual(['TITLES', 'DRAFT', 'EDIT']);
    const edit = responses[2].renderedPrompt;
    // The editor gets the draft as written (Markdown) and the checking, gap and analysis steps.
    expect(edit).toContain('Founding Trace Foundation and Supporting Tibetan Communities');
    expect(edit).toContain('Check: open the source pages behind the draft');
    expect(edit).toContain('a ## section "Our Take"');
    // The final article is the editor's version; the draft (without analysis yet) gave no note.
    expect(task.bodyHtml).toContain('(edited)');
    const draftStage = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'DRAFT' } })).outputJson ?? '{}');
    expect(draftStage.warnings.join(' ')).not.toMatch(/analysis section/);
    expect(JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'EDIT' } })).outputJson ?? '{}').analysisSection).toBe('Our Take');

    // Without the analysis section: still written, with a review note.
    const plain = await run('celebrity-editor-writer', 'Robert Soros', siteEn, { DRAFT: draft.replace(/Andrea/g, 'Robert'), EDIT: draft.replace(/Andrea/g, 'Robert') }, 'pro:editor-plain');
    expect(plain.final.status).toBe('LOGIN_REQUIRED');
    const editStage = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: plain.task.id, key: 'EDIT' } })).outputJson ?? '{}');
    expect(editStage.warnings).toContain('No “Our Take” analysis section was found.');
  });

  it('Cloud: a question cloud from the keyword and its related searches, then an answer-first article with “What We Don’t Know”', async () => {
    const article = withSection("What We Don't Know About Andrea", ANALYSIS_TEXT);
    const { task, final, responses } = await run('celebrity-cloud-writer', 'Andrea Soros Colombel', siteDe, { QUESTIONS: QUESTION_CLOUD, ARTICLE: article }, 'pro:cloud');
    expect(final.status).toBe('LOGIN_REQUIRED');
    expect(task.categoryName).toBe('Prominente');
    expect(responses.filter((r) => r.stageKey !== 'IMAGES').map((r) => r.stageKey)).toEqual(['TITLES', 'QUESTIONS', 'ARTICLE']);
    const [, questions, write] = responses.filter((r) => r.stageKey !== 'IMAGES').map((r) => r.renderedPrompt);
    expect(questions).toContain('Map what readers really want to know about the person behind "Andrea Soros Colombel"');
    expect(questions).toContain('This step is RESEARCH ONLY');
    expect(questions).toContain('CONFIRMED (two or more independent reliable sources) / SINGLE SOURCE / NOT PUBLIC / FALSE CLAIM');
    expect(questions).toContain('Write the notes in German');
    // The article prompt carries the question cloud and the answer-first method, in German; nothing unfilled.
    expect(write).toContain('Is she a hedge fund manager? — No; bio sites repeat this without a source. — FALSE CLAIM');
    expect(write).toContain('Open every section with the direct answer');
    expect(write).toContain('"Was über <Vorname> nicht bekannt ist"');
    expect(write).toContain('Write in German for readers in Germany');
    for (const p of [questions, write]) expect(p).not.toMatch(/\{\{|\}\}/);
    const stage = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'ARTICLE' } })).outputJson ?? '{}');
    expect(stage).toMatchObject({ faqs: 5, analysisSection: "What We Don't Know About Andrea" });
    expect(task.researchNotes).toContain('Question cloud');
  });

  it('Sixposts: the six key things, then six numbered sections and “The Bigger Picture”; fewer than six are kept, never padded', async () => {
    const article = withSection('The Bigger Picture', ANALYSIS_TEXT);
    const { task, final, responses } = await run('celebrity-sixposts-writer', 'Andrea Colombel', siteEn, { SIX_THINGS: ['Andrea Soros is a philanthropist.', SIX_THINGS], ARTICLE: article }, 'pro:sixposts');
    expect(final.status).toBe('LOGIN_REQUIRED');
    expect(task.categoryName).toBe('Celebrity');
    // A short research answer is asked again, as in the other writers.
    expect(responses.filter((r) => r.stageKey !== 'IMAGES').map((r) => `${r.stageKey}:${r.status}`)).toEqual(['TITLES:COMPLETED', 'SIX_THINGS:REJECTED', 'SIX_THINGS:COMPLETED', 'ARTICLE:COMPLETED']);
    const research = responses[1].renderedPrompt;
    expect(research).toContain('Find the six most important things readers should know');
    expect(research).toContain('Never pad with guesses or filler.');
    const write = responses[3].renderedPrompt;
    expect(write).toContain('Only three things are reliably documented.');
    expect(write).toContain('numbered: "1. <headline>", "2. <headline>" … up to "6. <headline>"');
    expect(write).toContain('never invent a thing to reach six');
    expect(write).toContain('a ## section "The Bigger Picture"');
    expect(write).toContain('Write in US English for readers in United States');
    for (const p of [research, write]) expect(p).not.toMatch(/\{\{|\}\}/);
    const stage = JSON.parse((await client.articleStage.findFirstOrThrow({ where: { taskId: task.id, key: 'ARTICLE' } })).outputJson ?? '{}');
    expect(stage).toMatchObject({ faqs: 5, analysisSection: 'The Bigger Picture' });
    // The German heading is read too; a missing one is only a review note.
    expect(parseCelebrityProArticle(withSection('Das Gesamtbild', ANALYSIS_TEXT), 'de', TITLE, 'celebrity-sixposts-writer').analysisSection).toBe('Das Gesamtbild');
    expect(parseCelebrityProArticle(BASE, 'en', TITLE, 'celebrity-sixposts-writer').warnings).toContain('No “The Bigger Picture” analysis section was found.');
    expect(parseCelebrityProArticle(withSection('Was über Andrea nicht bekannt ist', ANALYSIS_TEXT), 'de', TITLE, 'celebrity-cloud-writer').analysisSection).toBe('Was über Andrea nicht bekannt ist');
    expect(parseCelebrityProArticle(BASE, 'en', TITLE, 'celebrity-cloud-writer').warnings).toContain('No “What We Don’t Know” analysis section was found.');
  });

  it('reads the article and the research answers: format problems ask again, a missing analysis section is only noted', () => {
    const ok = parseCelebrityProArticle(withSection('Unsere Einordnung: Ein stiller Weg', ANALYSIS_TEXT), 'de', TITLE, 'celebrity-insight-writer');
    expect(ok.problems).toEqual([]);
    expect(ok.analysisSection).toBe('Unsere Einordnung: Ein stiller Weg');
    const noTable = parseCelebrityProArticle(BASE.replace(/\| Attribute[\s\S]*?\n\n/, ''), 'en', TITLE, 'celebrity-story-writer');
    expect(noTable.problems.join(' ')).toMatch(/Family Profile table is missing/);
    expect(noTable.warnings.join(' ')).toMatch(/No “What … Story Tells Us” analysis section/);
    expect(researchProblem('Too short.')).toMatch(/too short/);
    expect(researchProblem('No links here. '.repeat(40))).toMatch(/named no sources/);
    expect(researchProblem(RESEARCH)).toBeNull();
  });

  it('are offered as person writers everywhere a writer is chosen, by name in imports, and in the workflow', async () => {
    const { writerChoices, personWriterChoices } = await import('@/lib/writers/options');
    const { normalizeWriter } = await import('@/lib/campaigns/router');
    const { moduleToWriterType, writerTypeToModule, isCelebrityModule } = await import('@/lib/domain');
    const { categoryRuleFor, profileTableFor, keepsAnswerOrder } = await import('@/lib/writers/rules');
    const { expectedFaqCount } = await import('@/lib/writer-config');
    for (const [key, short, type] of [
      ['celebrity-insight-writer', 'Insight', 'INSIGHT'],
      ['celebrity-story-writer', 'Story', 'STORY'],
      ['celebrity-editor-writer', 'Editor', 'EDITOR'],
      ['celebrity-cloud-writer', 'Cloud', 'CLOUD'],
      ['celebrity-sixposts-writer', 'Sixposts', 'SIXPOSTS'],
    ] as const) {
      expect(writerChoices().find((w) => w.key === key)?.short).toBe(short);
      expect(personWriterChoices().map((w) => w.key)).toContain(key);
      expect(normalizeWriter(`celebrity ${short.toLowerCase()}`)).toBe(key);
      expect(normalizeWriter(short)).toBe(key);
      expect(writerTypeToModule(moduleToWriterType(key))).toBe(key);
      expect(moduleToWriterType(key)).toBe(type);
      expect(isCelebrityModule(key)).toBe(true);
      expect(categoryRuleFor(key)).toEqual({ mode: 'celebrity' });
      expect(profileTableFor(key, 'de')).toEqual({ required: true, heading: 'Familienprofil' });
      expect(keepsAnswerOrder(key)).toBe(true);
      expect(expectedFaqCount(key, { faqCount: 7, tigramFaqCount: 7 })).toBe(5);
    }
  });
});
