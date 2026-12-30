import { z } from 'zod';
import { db } from '../db';
import { audit } from '../audit';
import { parseJson } from '../json';
import { isCelebrityModule, normalizeKeyword, writerTypeToModule } from '../domain';
import { parseImport } from '../campaigns/parse';
import { classifyKeyword, normalizeWriter } from '../campaigns/router';
import { MAX_SECONDARY_KEYWORDS } from '../content/text';
import { createAppChatGPTRequest } from '../chatgpt/jobs';
import crypto from 'node:crypto';

/**
 * The keyword library (owner request 2026-12-27): “a Keywords option with all keywords — the ones I used before
 * fetched, and the ones I add myself — in my format (Primary Keyword, Secondary Keywords, Title, Related Details).
 * When I write for a website, suggest random keywords from it, as many as I choose, and never again one already used
 * on that website.”
 *
 * Which websites use a keyword is read live from the articles (not cancelled), the workflows' keywords, the campaign
 * lines waiting to be written and the published posts, so it is always current: a deleted article frees its keyword,
 * as everywhere else in the app.
 */

export interface KeywordUse {
  websiteId: string;
  websiteName: string;
  /** The website's language: a keyword used on a German website is German (owner request 2026-12-30). */
  language: KeywordLanguage;
}

/** A keyword's language and type (owner request 2026-12-28: “German separate, Tigram separate, Celebrity separate”). */
export type KeywordLanguage = 'en' | 'de';
/** PERSON: the celebrity writers (people); GENERAL: Tigram (topics). */
export type KeywordKind = 'PERSON' | 'GENERAL';

/** Where a keyword's language or type came from; only SURE ones are suggested. */
export type InfoSource = 'OWNER' | 'USAGE' | 'CHATGPT' | 'GUESS' | 'UNSURE';
const SURE: InfoSource[] = ['OWNER', 'USAGE', 'CHATGPT'];

export interface LibraryEntry {
  id: string;
  keyword: string;
  language: KeywordLanguage;
  kind: KeywordKind;
  /** Both confirmed (by the owner, the keyword's articles or ChatGPT): only these are suggested. */
  sure: boolean;
  /** Waiting for ChatGPT's check. */
  checking: boolean;
  /** ChatGPT could not tell: the owner sets it. */
  unsure: boolean;
  secondaryKeywords: string[];
  title: string | null;
  relatedDetails: string | null;
  source: 'MANUAL' | 'HISTORY';
  createdAt: string;
  usedOn: KeywordUse[];
  /** Used on a German website: always German, whatever its words, ChatGPT or an earlier choice say. */
  germanSite: boolean;
}

/** Lines of a campaign that will become (or are) articles on their website. */
const PLANNED_ROW = ['READY', 'QUEUED', 'NEEDS_WRITER', 'NEEDS_CATEGORY'];

/** A website a keyword is used on: its name and language. */
type SiteUse = { name: string; language: KeywordLanguage };
/** Normalized keyword → the websites it is used on. */
type Usage = Map<string, Map<string, SiteUse>>;

/** Every website each keyword is used on (normalized keyword → websites). */
async function usageMap(): Promise<Usage> {
  const sites = new Map((await db.website.findMany({ select: { id: true, name: true, language: true } })).map((s) => [s.id, { name: s.name, language: langOf(s.language) }]));
  const map: Usage = new Map();
  const add = (norm: string, websiteId: string | null | undefined) => {
    if (!norm || !websiteId) return;
    let m = map.get(norm);
    if (!m) map.set(norm, (m = new Map()));
    m.set(websiteId, sites.get(websiteId) ?? { name: websiteId, language: 'en' });
  };
  for (const t of await db.articleTask.findMany({ where: { status: { not: 'CANCELLED' } }, select: { normalizedKeyword: true, websiteId: true } })) add(t.normalizedKeyword, t.websiteId);
  for (const k of await db.workflowKeyword.findMany({ where: { status: { not: 'SKIPPED' } }, select: { normalizedKeyword: true, workflow: { select: { websiteId: true } } } })) add(k.normalizedKeyword, k.workflow.websiteId);
  for (const r of await db.campaignRow.findMany({ where: { status: { in: PLANNED_ROW }, campaign: { status: { not: 'CANCELLED' } } }, select: { normalizedKeyword: true, websiteId: true } })) add(r.normalizedKeyword, r.websiteId);
  for (const p of await db.linkTarget.findMany({ where: { status: 'ACTIVE', keyword: { not: null } }, select: { keyword: true, websiteId: true } })) add(normalizeKeyword(p.keyword ?? ''), p.websiteId);
  return map;
}

const usesOf = (usage: Usage, norm: string): KeywordUse[] => [...(usage.get(norm) ?? new Map<string, SiteUse>())].map(([websiteId, site]) => ({ websiteId, websiteName: site.name, language: site.language })).sort((a, b) => a.websiteName.localeCompare(b.websiteName));

/** Used on a German website (owner request 2026-12-30: “never shown as English, even when its words are English”). */
const usedOnGerman = (usage: Usage, norm: string): boolean => [...(usage.get(norm)?.values() ?? [])].some((s) => s.language === 'de');

function langOf(v: string | null | undefined): KeywordLanguage {
  return v === 'de' ? 'de' : 'en';
}
const kindOf = (v: string | null | undefined): KeywordKind => (v === 'GENERAL' ? 'GENERAL' : 'PERSON');

/** German by its words (a title or related details in German) or, without them, by German letters in the keyword. */
const GERMAN_WORDS = /\b(wer ist|alles über|ehefrau|ehemann|tochter|sohn|mutter|vater|vermögen|freundin|freund von|kinder|geschwister|wie alt|verheiratet|eltern|bruder|schwester|ex-frau|ex-mann|lebensgefährtin|lebensgefährte|partnerin|was macht|heute)\b/i;
const ENGLISH_WORDS = /\b(who is|all about|wife|husband|daughter|son|mother|father|net worth|how old|married|parents|brother|sister|ex-wife|ex-husband|girlfriend|boyfriend|partner|today|what is|how to|best)\b/i;

export function guessLanguage(e: { keyword: string; title?: string | null; relatedDetails?: string | null }): KeywordLanguage {
  const text = `${e.title ?? ''} ${e.relatedDetails ?? ''}`;
  if (GERMAN_WORDS.test(text)) return 'de';
  if (ENGLISH_WORDS.test(text)) return 'en';
  return /[äöüß]/i.test(e.keyword) || GERMAN_WORDS.test(e.keyword) ? 'de' : 'en';
}

/** A person (celebrity writers) or a topic (Tigram): the app's keyword router, then the title's and details' words. */
export function guessKind(e: { keyword: string; title?: string | null; relatedDetails?: string | null }, language: KeywordLanguage = 'en'): KeywordKind {
  const writer = classifyKeyword(e.keyword, language).writer;
  if (writer === 'tigram-writer') return 'GENERAL';
  if (writer) return 'PERSON';
  if (e.relatedDetails) return 'PERSON';
  if (/^(who is|wer ist)\b|all about|alles über|net worth|vermögen/i.test(e.title ?? '')) return 'PERSON';
  if (/^(how|what|why|best|top \d+|\d+ )|\b(ideas|guide|tips|review)\b/i.test(`${e.keyword} ${e.title ?? ''}`)) return 'GENERAL';
  return 'PERSON';
}

/** What the articles, campaign lines and workflow keywords say about each keyword: their websites' languages and writers. */
async function evidence(): Promise<Map<string, { languages: Set<KeywordLanguage>; kinds: Set<KeywordKind> }>> {
  const map = new Map<string, { languages: Set<KeywordLanguage>; kinds: Set<KeywordKind> }>();
  const add = (norm: string, language: string | null | undefined, moduleKey: string | null | undefined) => {
    if (!norm) return;
    let e = map.get(norm);
    if (!e) map.set(norm, (e = { languages: new Set(), kinds: new Set() }));
    if (language === 'en' || language === 'de') e.languages.add(language);
    if (moduleKey) e.kinds.add(isCelebrityModule(moduleKey) ? 'PERSON' : 'GENERAL');
  };
  for (const t of await db.articleTask.findMany({ select: { normalizedKeyword: true, language: true, moduleKey: true } })) add(t.normalizedKeyword, t.language, t.moduleKey);
  const siteLanguage = new Map((await db.website.findMany({ select: { id: true, language: true } })).map((s) => [s.id, s.language]));
  for (const r of await db.campaignRow.findMany({ where: { status: { not: 'INVALID' } }, select: { normalizedKeyword: true, language: true, writer: true, websiteId: true } })) add(r.normalizedKeyword, r.language ?? (r.websiteId ? siteLanguage.get(r.websiteId) : null), r.writer);
  for (const k of await db.workflowKeyword.findMany({ select: { normalizedKeyword: true, writerType: true, workflow: { select: { website: { select: { language: true } } } } } })) add(k.normalizedKeyword, k.workflow.website.language, writerTypeToModule(k.writerType));
  return map;
}

/** The language and type of a keyword without a set value: what its articles say when they agree, else a guess. */
function infer(e: { keyword: string; title: string | null; relatedDetails: string | null; normalizedKeyword: string }, ev: Map<string, { languages: Set<KeywordLanguage>; kinds: Set<KeywordKind> }>): { language: KeywordLanguage; kind: KeywordKind; languageSource: InfoSource; kindSource: InfoSource } {
  const known = ev.get(e.normalizedKeyword);
  const langKnown = known && known.languages.size === 1;
  const language = langKnown ? [...known!.languages][0] : guessLanguage(e);
  const kindKnown = known && known.kinds.size === 1;
  const kind = kindKnown ? [...known!.kinds][0] : guessKind(e, language);
  return { language, kind, languageSource: langKnown ? 'USAGE' : 'GUESS', kindSource: kindKnown ? 'USAGE' : 'GUESS' };
}

/**
 * Keywords without a language or type get one (also all keywords added before these existed): from their own articles
 * when those agree (USAGE), else worked out from the words (GUESS, which ChatGPT checks next). A guess, or ChatGPT's
 * “unsure”, is replaced as soon as the keyword's articles say it. The owner's choice is never changed.
 */
async function fillLanguageAndKind(ev?: Awaited<ReturnType<typeof evidence>>): Promise<number> {
  const open = await db.keywordEntry.findMany({ where: { OR: [{ language: null }, { kind: null }, { languageSource: null }, { kindSource: null }, { languageSource: { in: ['GUESS', 'UNSURE'] } }, { kindSource: { in: ['GUESS', 'UNSURE'] } }] } });
  if (!open.length) return 0;
  const facts = ev ?? (await evidence());
  const updates = open.flatMap((k) => {
    const found = infer(k, facts);
    const data: Record<string, string> = {};
    const weak = (s: string | null) => !s || s === 'GUESS' || s === 'UNSURE';
    if (!k.language || !k.languageSource) Object.assign(data, { language: k.language && k.languageSource ? k.language : found.language, languageSource: k.language && !k.languageSource ? 'OWNER' : found.languageSource });
    else if (weak(k.languageSource) && found.languageSource === 'USAGE') Object.assign(data, { language: found.language, languageSource: 'USAGE' });
    if (!k.kind || !k.kindSource) Object.assign(data, { kind: k.kind && k.kindSource ? k.kind : found.kind, kindSource: k.kind && !k.kindSource ? 'OWNER' : found.kindSource });
    else if (weak(k.kindSource) && found.kindSource === 'USAGE') Object.assign(data, { kind: found.kind, kindSource: 'USAGE' });
    return Object.keys(data).length ? [db.keywordEntry.update({ where: { id: k.id }, data })] : [];
  });
  for (let i = 0; i < updates.length; i += 200) await db.$transaction(updates.slice(i, i + 200));
  return updates.length;
}

/** The prompt of one ChatGPT check: numbered lines “keyword | title | details”. */
export function keywordCheckPrompt(rows: { keyword: string; title: string | null; relatedDetails: string | null }[]): string {
  const cell = (s: string | null) => (s ?? '').replace(/[|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim();
  return [
    'You sort keywords for blog articles. For each numbered line below (keyword | title | details) decide two things:',
    '- LANGUAGE: DE when the article is for German-speaking readers (German words in the keyword, title or details, or a person known mainly in Germany, Austria or Switzerland); EN when it is for English-speaking readers.',
    "- TYPE: PERSON when the article is about a person (a celebrity, or a celebrity's partner, ex-partner, child, parent or other relative); TOPIC when it is about anything else (how-to, ideas, products, places, events).",
    'When you are not sure about one of them, write UNSURE for it. Do not guess. Do not search the web.',
    '',
    'Answer only with one line per keyword, in this exact format and nothing else:',
    '<number> | <EN or DE or UNSURE> | <PERSON or TOPIC or UNSURE>',
    '',
    ...rows.map((r, i) => `${i + 1}. ${cell(r.keyword)} | ${cell(r.title)} | ${cell(r.relatedDetails)}`),
  ].join('\n');
}

/** ChatGPT's answer: line number → language and type (null where it was unsure or the line is missing). */
export function parseKeywordCheck(text: string): Map<number, { language: KeywordLanguage | null; kind: KeywordKind | null }> {
  const out = new Map<number, { language: KeywordLanguage | null; kind: KeywordKind | null }>();
  for (const m of text.matchAll(/^\W*(\d{1,4})\W*?[.)]?\s*\|?\s*(EN|DE|UNSURE)\s*\|\s*(PERSON|TOPIC|UNSURE)\b/gim)) {
    const lang = m[2].toUpperCase();
    const kind = m[3].toUpperCase();
    out.set(Number(m[1]), { language: lang === 'EN' ? 'en' : lang === 'DE' ? 'de' : null, kind: kind === 'PERSON' ? 'PERSON' : kind === 'TOPIC' ? 'GENERAL' : null });
  }
  return out;
}

const CHECK_BATCH = 100;
const CHECK_MAX_PENDING = 10;

/**
 * Read ChatGPT's finished checks: its answer replaces guesses (never the owner's choice or what the articles say);
 * “unsure” marks the keyword for the owner. A failed check, or an answer without readable lines, is asked again later.
 */
export async function applyKeywordChecks(): Promise<number> {
  const waiting = await db.keywordEntry.findMany({ where: { checkResponseId: { not: null } } });
  if (!waiting.length) return 0;
  const ids = [...new Set(waiting.map((k) => k.checkResponseId!))];
  const responses = new Map((await db.chatGPTResponse.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, resultText: true } })).map((r) => [r.id, r]));
  let applied = 0;
  for (const id of ids) {
    const res = responses.get(id);
    const rows = waiting.filter((k) => k.checkResponseId === id);
    if (res && res.status === 'PENDING') continue;
    const answers = res?.status === 'COMPLETED' ? parseKeywordCheck(res.resultText ?? '') : new Map();
    const updates = rows.map((k) => {
      const a = answers.get(k.checkIndex ?? -1);
      const data: Record<string, unknown> = { checkResponseId: null, checkIndex: null };
      // Nothing readable for this keyword: it is asked again with the next check.
      if (a && !SURE.includes(k.languageSource as InfoSource)) Object.assign(data, a.language ? { language: a.language, languageSource: 'CHATGPT' } : { languageSource: 'UNSURE' });
      if (a && !SURE.includes(k.kindSource as InfoSource)) Object.assign(data, a.kind ? { kind: a.kind, kindSource: 'CHATGPT' } : { kindSource: 'UNSURE' });
      return db.keywordEntry.update({ where: { id: k.id }, data });
    });
    await db.$transaction(updates);
    applied += rows.length;
  }
  return applied;
}

/** Send the keywords whose language or type is only a guess to ChatGPT, 100 per prompt (at most 10 prompts waiting). */
export async function requestKeywordChecks(): Promise<number> {
  const pending = new Set((await db.keywordEntry.findMany({ where: { checkResponseId: { not: null } }, select: { checkResponseId: true }, distinct: ['checkResponseId'] })).map((k) => k.checkResponseId));
  const room = CHECK_MAX_PENDING - pending.size;
  if (room <= 0) return 0;
  const open = await db.keywordEntry.findMany({ where: { removedAt: null, checkResponseId: null, OR: [{ languageSource: 'GUESS' }, { kindSource: 'GUESS' }] }, orderBy: { createdAt: 'asc' }, take: room * CHECK_BATCH });
  let sent = 0;
  for (let i = 0; i < open.length; i += CHECK_BATCH) {
    const rows = open.slice(i, i + CHECK_BATCH);
    const { responseId } = await createAppChatGPTRequest({ stageKey: 'KEYWORD_CHECK', operationId: `keyword-check:${crypto.randomUUID()}`, prompt: keywordCheckPrompt(rows), language: 'en', timeoutSec: 300 });
    await db.$transaction(rows.map((k, n) => db.keywordEntry.update({ where: { id: k.id }, data: { checkResponseId: responseId, checkIndex: n + 1 } })));
    sent += rows.length;
  }
  return sent;
}

/**
 * Owner request 2026-12-30: “keywords used on a German website must not show under English, even when they are in
 * English”. A keyword used on a German website (as its “Used on” shows) is German and confirmed, whatever its words,
 * ChatGPT or an earlier choice said; it is then neither listed nor suggested as English. Returns how many changed.
 */
async function keepGermanSiteKeywords(usage: Usage): Promise<number> {
  const open = await db.keywordEntry.findMany({ where: { OR: [{ language: null }, { language: { not: 'de' } }, { languageSource: null }, { languageSource: { notIn: SURE } }] }, select: { id: true, normalizedKeyword: true } });
  const ids = open.filter((k) => usedOnGerman(usage, k.normalizedKeyword)).map((k) => k.id);
  let changed = 0;
  for (let i = 0; i < ids.length; i += 500) changed += (await db.keywordEntry.updateMany({ where: { id: { in: ids.slice(i, i + 500) } }, data: { language: 'de', languageSource: 'USAGE' } })).count;
  return changed;
}

/**
 * Bring the language and type up to date: the articles, the German websites, ChatGPT's finished checks, then new
 * checks for guesses (a keyword made German by its website is not sent to ChatGPT for its language).
 */
async function refreshLanguageAndKind(usage?: Usage): Promise<void> {
  await fillLanguageAndKind();
  await keepGermanSiteKeywords(usage ?? (await usageMap()));
  await applyKeywordChecks();
  await requestKeywordChecks();
}

function toEntry(row: { id: string; keyword: string; secondaryKeywords: string; title: string | null; relatedDetails: string | null; source: string; createdAt: Date; normalizedKeyword: string; language: string | null; kind: string | null; languageSource: string | null; kindSource: string | null; checkResponseId: string | null }, usage: Usage): LibraryEntry {
  return {
    id: row.id,
    keyword: row.keyword,
    language: langOf(row.language),
    kind: kindOf(row.kind),
    sure: SURE.includes(row.languageSource as InfoSource) && SURE.includes(row.kindSource as InfoSource),
    checking: Boolean(row.checkResponseId),
    unsure: row.languageSource === 'UNSURE' || row.kindSource === 'UNSURE',
    secondaryKeywords: parseJson<string[]>(row.secondaryKeywords, []),
    title: row.title,
    relatedDetails: row.relatedDetails,
    source: row.source === 'HISTORY' ? 'HISTORY' : 'MANUAL',
    createdAt: row.createdAt.toISOString(),
    usedOn: usesOf(usage, row.normalizedKeyword),
    germanSite: usedOnGerman(usage, row.normalizedKeyword),
  };
}

/**
 * Fetch the keywords used before: articles, campaign lines and workflow keywords that are not in the library yet are
 * added (as “from your articles”). Entries already in the library are never changed. Returns how many were added.
 */
export async function syncKeywordHistory(usage?: Usage): Promise<number> {
  const known = new Set((await db.keywordEntry.findMany({ select: { normalizedKeyword: true } })).map((k) => k.normalizedKeyword));
  const found = new Map<string, { keyword: string; secondaryKeywords: string[]; title: string | null }>();
  const take = (keyword: string, normalized: string, secondary: string, title: string | null) => {
    const norm = normalized || normalizeKeyword(keyword);
    if (!norm || norm.length < 2 || known.has(norm)) return;
    const s = parseJson<string[]>(secondary, []).filter((x) => typeof x === 'string' && x.trim());
    const have = found.get(norm);
    // Keep the most complete version (with secondary keywords and a title).
    if (!have || (s.length > have.secondaryKeywords.length && !have.title) || (!have.title && title)) found.set(norm, { keyword: keyword.trim(), secondaryKeywords: s.length ? s : (have?.secondaryKeywords ?? []), title: title ?? have?.title ?? null });
  };
  for (const t of await db.articleTask.findMany({ select: { keyword: true, normalizedKeyword: true, secondaryKeywords: true, exampleTitle: true } })) take(t.keyword, t.normalizedKeyword, t.secondaryKeywords, t.exampleTitle);
  for (const r of await db.campaignRow.findMany({ where: { status: { not: 'INVALID' } }, select: { keyword: true, normalizedKeyword: true, secondaryKeywords: true, exampleTitle: true } })) take(r.keyword, r.normalizedKeyword, r.secondaryKeywords, r.exampleTitle);
  for (const k of await db.workflowKeyword.findMany({ select: { keyword: true, normalizedKeyword: true, secondaryKeywords: true, exampleTitle: true } })) take(k.keyword, k.normalizedKeyword, k.secondaryKeywords, k.exampleTitle);
  const rows = [...found].map(([normalizedKeyword, v]) => ({ keyword: v.keyword.slice(0, 160), normalizedKeyword, secondaryKeywords: JSON.stringify(v.secondaryKeywords.slice(0, MAX_SECONDARY_KEYWORDS)), title: v.title, source: 'HISTORY' }));
  for (let i = 0; i < rows.length; i += 200) await db.keywordEntry.createMany({ data: rows.slice(i, i + 200) });
  // Their language and type come from the articles (the website's language, the writer used); guesses go to ChatGPT.
  await refreshLanguageAndKind(usage);
  return rows.length;
}

export const addKeywordsSchema = z.object({
  text: z.string().max(5_000_000),
  /** For the pasted keywords (a Language or Writer column wins): unset = worked out per keyword. */
  language: z.enum(['en', 'de']).optional(),
  kind: z.enum(['PERSON', 'GENERAL']).optional(),
});

/** A keyword's type from an import's writer column (“celebrity”, “tigram”, “safe bio”, …). */
function kindFromWriter(value: string | null): KeywordKind | null {
  const key = normalizeWriter(value);
  return key ? (isCelebrityModule(key) ? 'PERSON' : 'GENERAL') : null;
}

/**
 * Add keywords in the owner's format (a sheet pasted with its header: Primary Keyword, Secondary Keywords, Title,
 * Related Details), or any format Bulk Campaigns reads. A keyword already in the library gets the new title and
 * related details, and its secondary keywords are merged.
 */
export async function addKeywords(raw: unknown): Promise<{ added: number; updated: number; skipped: { line: number; keyword: string; reason: string }[]; notes: string[] }> {
  const input = addKeywordsSchema.parse(raw);
  const { text } = input;
  const parsed = parseImport(text, { maxRows: 20_000 });
  const notes = parsed.problems.filter((p) => !/^No keywords found/.test(p));
  const skipped: { line: number; keyword: string; reason: string }[] = [];
  let added = 0;
  let updated = 0;
  // The last line wins when the same keyword is pasted twice.
  const rows = new Map<string, (typeof parsed.rows)[number]>();
  for (const row of parsed.rows) {
    // Too many secondary keywords is not a reason to leave a keyword out of the library (only the first ones are kept).
    const errors = row.errors.filter((e) => !/secondary keywords/.test(e));
    if (errors.length) {
      skipped.push({ line: row.line, keyword: row.keyword, reason: errors.join(' ') });
      continue;
    }
    rows.set(normalizeKeyword(row.keyword), row);
  }
  let trimmed = 0;
  for (const [normalizedKeyword, row] of rows) {
    const secondary = row.secondaryKeywords.filter((s) => normalizeKeyword(s) !== normalizedKeyword);
    if (secondary.length > MAX_SECONDARY_KEYWORDS) trimmed++;
    const existing = await db.keywordEntry.findUnique({ where: { normalizedKeyword } });
    // Set by a Language / Writer column or the form; otherwise worked out (fillLanguageAndKind).
    const language = (row.language === 'de' || row.language === 'en' ? row.language : null) ?? input.language ?? null;
    const kind = kindFromWriter(row.writer) ?? input.kind ?? null;
    if (existing) {
      const merged = [...new Map([...parseJson<string[]>(existing.secondaryKeywords, []), ...secondary].map((s) => [normalizeKeyword(s), s])).values()].slice(0, MAX_SECONDARY_KEYWORDS);
      await db.keywordEntry.update({ where: { id: existing.id }, data: { keyword: row.keyword, secondaryKeywords: JSON.stringify(merged), title: row.exampleTitle ?? existing.title, relatedDetails: row.relatedDetails ?? existing.relatedDetails, source: 'MANUAL', removedAt: null, ...(language ? { language, languageSource: 'OWNER' } : {}), ...(kind ? { kind, kindSource: 'OWNER' } : {}) } });
      updated++;
    } else {
      await db.keywordEntry.create({ data: { keyword: row.keyword, normalizedKeyword, secondaryKeywords: JSON.stringify(secondary.slice(0, MAX_SECONDARY_KEYWORDS)), title: row.exampleTitle, relatedDetails: row.relatedDetails, source: 'MANUAL', language, kind, languageSource: language ? 'OWNER' : null, kindSource: kind ? 'OWNER' : null } });
      added++;
    }
  }
  if (trimmed) notes.push(`${trimmed} keyword(s) had more than ${MAX_SECONDARY_KEYWORDS} secondary keywords; the first ${MAX_SECONDARY_KEYWORDS} were kept.`);
  await refreshLanguageAndKind();
  await audit('keywords.add', 'KeywordEntry', null, { added, updated, skipped: skipped.length });
  return { added, updated, skipped, notes };
}

export const listKeywordsSchema = z.object({
  q: z.string().max(200).optional(),
  websiteId: z.string().max(40).optional(),
  usage: z.enum(['all', 'unused', 'used']).default('all'),
  language: z.enum(['all', 'en', 'de']).default('all'),
  kind: z.enum(['all', 'PERSON', 'GENERAL']).default('all'),
  /** sure: confirmed; checking: waiting for ChatGPT; unsure: ChatGPT could not tell (the owner sets it). */
  status: z.enum(['all', 'sure', 'checking', 'unsure']).default('all'),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

/**
 * The library, newest first, with the websites each keyword is used on. With a website: `unused` keeps the keywords
 * not used on it, `used` the ones used on it. Keywords used before are fetched first.
 */
export async function listKeywords(raw: unknown): Promise<{ rows: LibraryEntry[]; total: number; counts: { all: number; unused: number | null; used: number | null }; fetched: number; checking: number; unsure: number }> {
  const input = listKeywordsSchema.parse(raw);
  const usage = await usageMap();
  const fetched = await syncKeywordHistory(usage);
  const q = input.q?.trim().toLowerCase();
  const statusWhere =
    input.status === 'sure'
      ? { languageSource: { in: SURE }, kindSource: { in: SURE } }
      : input.status === 'checking'
        ? { checkResponseId: { not: null } }
        : input.status === 'unsure'
          ? { OR: [{ languageSource: 'UNSURE' }, { kindSource: 'UNSURE' }] }
          : {};
  const all = await db.keywordEntry.findMany({
    where: { removedAt: null, ...(input.language !== 'all' ? { language: input.language } : {}), ...(input.kind !== 'all' ? { kind: input.kind } : {}), ...statusWhere },
    orderBy: [{ createdAt: 'desc' }, { keyword: 'asc' }],
  });
  const matches = q ? all.filter((k) => k.normalizedKeyword.includes(q) || (k.title ?? '').toLowerCase().includes(q) || (k.relatedDetails ?? '').toLowerCase().includes(q) || k.secondaryKeywords.toLowerCase().includes(q)) : all;
  const usedHere = (norm: string) => Boolean(input.websiteId && usage.get(norm)?.has(input.websiteId));
  const filtered = input.websiteId && input.usage !== 'all' ? matches.filter((k) => (input.usage === 'used' ? usedHere(k.normalizedKeyword) : !usedHere(k.normalizedKeyword))) : matches;
  const usedCount = input.websiteId ? matches.filter((k) => usedHere(k.normalizedKeyword)).length : null;
  return {
    rows: filtered.slice(input.offset, input.offset + input.limit).map((k) => toEntry(k, usage)),
    total: filtered.length,
    counts: { all: matches.length, used: usedCount, unused: usedCount === null ? null : matches.length - usedCount },
    fetched,
    checking: await db.keywordEntry.count({ where: { removedAt: null, checkResponseId: { not: null } } }),
    unsure: await db.keywordEntry.count({ where: { removedAt: null, OR: [{ languageSource: 'UNSURE' }, { kindSource: 'UNSURE' }] } }),
  };
}

export const deleteKeywordsSchema = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(20_000) });

/**
 * Remove keywords from the library (articles and campaigns are not touched). They stay hidden, so the keywords of
 * earlier articles are not fetched back; pasting a keyword again brings it back.
 */
export async function deleteKeywords(raw: unknown): Promise<{ deleted: number }> {
  const { ids } = deleteKeywordsSchema.parse(raw);
  const res = await db.keywordEntry.updateMany({ where: { id: { in: ids }, removedAt: null }, data: { removedAt: new Date() } });
  await audit('keywords.delete', 'KeywordEntry', null, { deleted: res.count });
  return { deleted: res.count };
}

export const setKeywordsInfoSchema = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1).max(20_000),
  language: z.enum(['en', 'de']).optional(),
  kind: z.enum(['PERSON', 'GENERAL']).optional(),
});

/**
 * Set the language or type of keywords (the owner's correction of what the app worked out). A keyword used on a German
 * website stays German (owner request 2026-12-30): setting it as English changes only its type, and `keptGerman` says
 * how many stayed German.
 */
export async function setKeywordsInfo(raw: unknown): Promise<{ changed: number; keptGerman: number }> {
  const { ids, language, kind } = setKeywordsInfoSchema.parse(raw);
  if (!language && !kind) return { changed: 0, keptGerman: 0 };
  let locked = new Set<string>();
  if (language === 'en') {
    const usage = await usageMap();
    const rows = await db.keywordEntry.findMany({ where: { id: { in: ids } }, select: { id: true, normalizedKeyword: true } });
    locked = new Set(rows.filter((k) => usedOnGerman(usage, k.normalizedKeyword)).map((k) => k.id));
  }
  const free = ids.filter((id) => !locked.has(id));
  let changed = 0;
  if (free.length) changed += (await db.keywordEntry.updateMany({ where: { id: { in: free } }, data: { ...(language ? { language, languageSource: 'OWNER' } : {}), ...(kind ? { kind, kindSource: 'OWNER' } : {}) } })).count;
  if (locked.size && kind) changed += (await db.keywordEntry.updateMany({ where: { id: { in: [...locked] } }, data: { kind, kindSource: 'OWNER' } })).count;
  await audit('keywords.set-info', 'KeywordEntry', null, { changed, keptGerman: locked.size, language, kind });
  return { changed, keptGerman: locked.size };
}

export const suggestKeywordsSchema = z.object({
  websiteId: z.string().min(1).max(40),
  count: z.coerce.number().int().min(1).max(500).default(10),
  /** Keywords already chosen (e.g. in the campaign's keyword box): not suggested again. */
  exclude: z.array(z.string().max(200)).max(5000).default([]),
  /** Celebrity (PERSON) or Tigram (GENERAL) keywords; ANY: both. Always in the website's language. */
  kind: z.enum(['PERSON', 'GENERAL', 'ANY']).default('ANY'),
  /**
   * With `kind: 'ANY'`: how many Celebrity and how many Tigram keywords (owner request 2026-12-29); `count` is then
   * not used. Without it, `count` keywords of both types together.
   */
  mix: z
    .object({ PERSON: z.coerce.number().int().min(0).max(500), GENERAL: z.coerce.number().int().min(0).max(500) })
    .refine((m) => m.PERSON + m.GENERAL >= 1 && m.PERSON + m.GENERAL <= 500, 'Choose between 1 and 500 keywords in total.')
    .optional(),
});

export type SuggestResult = {
  suggestions: LibraryEntry[];
  /** Unused keywords of the chosen type(s) for this website. */
  available: number;
  /** Unused keywords of each type for this website (whatever type is chosen). */
  byKind: Record<KeywordKind, number>;
  websiteName: string;
  language: KeywordLanguage;
  kind: KeywordKind | 'ANY';
  /** The Celebrity / Tigram split asked for, when there was one. */
  mix: Record<KeywordKind, number> | null;
  unconfirmed: number;
};

/**
 * Random keywords from the library that are not used on this website (not an article there, not in its workflow,
 * not waiting in a campaign for it, not a published post of it). `available`: how many unused ones there are.
 */
export async function suggestKeywords(raw: unknown, random: () => number = Math.random): Promise<SuggestResult> {
  const input = suggestKeywordsSchema.parse(raw);
  const site = await db.website.findUnique({ where: { id: input.websiteId }, select: { name: true, language: true } });
  if (!site) throw new Error('Website not found.');
  const usage = await usageMap();
  await syncKeywordHistory(usage);
  const exclude = new Set(input.exclude.map(normalizeKeyword));
  // Owner request 2026-12-28: only keywords in the website's language, and of the chosen type.
  const language = langOf(site.language);
  // Owner request 2026-12-28 (“no mistakes in the filtering”): only keywords whose language and type are sure.
  const unconfirmed = await db.keywordEntry.count({ where: { removedAt: null, OR: [{ languageSource: { notIn: SURE } }, { kindSource: { notIn: SURE } }, { languageSource: null }, { kindSource: null }] } });
  // A keyword used on a German website is never suggested for an English one (also checked here, not only stored).
  const unused = (await db.keywordEntry.findMany({ where: { removedAt: null, language, languageSource: { in: SURE }, kindSource: { in: SURE }, kind: { in: ['PERSON', 'GENERAL'] } } })).filter((k) => !usage.get(k.normalizedKeyword)?.has(input.websiteId) && !exclude.has(k.normalizedKeyword) && (language === 'de' || !usedOnGerman(usage, k.normalizedKeyword)));
  const byKind: Record<KeywordKind, number> = { PERSON: 0, GENERAL: 0 };
  for (const k of unused) byKind[k.kind as KeywordKind] += 1;
  const candidates = input.kind === 'ANY' ? unused : unused.filter((k) => k.kind === input.kind);
  // A fair random pick (Fisher–Yates on the candidates).
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const mix = input.kind === 'ANY' && input.mix ? input.mix : null;
  // A split: that many of each type (Celebrity first, then Tigram), each a fair random pick; fewer when fewer are unused.
  const picked = mix ? (['PERSON', 'GENERAL'] as const).flatMap((kind) => candidates.filter((k) => k.kind === kind).slice(0, mix[kind])) : candidates.slice(0, input.count);
  return { suggestions: picked.map((k) => toEntry(k, usage)), available: candidates.length, byKind, websiteName: site.name, language, kind: input.kind, mix, unconfirmed };
}

/** The owner's sheet format, to put suggestions into a keyword box (Bulk Campaigns, Workflow) or copy them. */
export const SHEET_HEADER = ['Primary Keyword', 'Secondary Keywords', 'Title', 'Related Details'].join('\t');
