import { z } from 'zod';
import { db } from '../db';
import { audit } from '../audit';
import { parseJson } from '../json';
import { normalizeKeyword } from '../domain';
import { parseImport } from '../campaigns/parse';
import { MAX_SECONDARY_KEYWORDS } from '../content/text';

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
}

export interface LibraryEntry {
  id: string;
  keyword: string;
  secondaryKeywords: string[];
  title: string | null;
  relatedDetails: string | null;
  source: 'MANUAL' | 'HISTORY';
  createdAt: string;
  usedOn: KeywordUse[];
}

/** Lines of a campaign that will become (or are) articles on their website. */
const PLANNED_ROW = ['READY', 'QUEUED', 'NEEDS_WRITER', 'NEEDS_CATEGORY'];

/** Every website each keyword is used on (normalized keyword → websites). */
async function usageMap(): Promise<Map<string, Map<string, string>>> {
  const sites = new Map((await db.website.findMany({ select: { id: true, name: true } })).map((s) => [s.id, s.name]));
  const map = new Map<string, Map<string, string>>();
  const add = (norm: string, websiteId: string | null | undefined) => {
    if (!norm || !websiteId) return;
    let m = map.get(norm);
    if (!m) map.set(norm, (m = new Map()));
    m.set(websiteId, sites.get(websiteId) ?? websiteId);
  };
  for (const t of await db.articleTask.findMany({ where: { status: { not: 'CANCELLED' } }, select: { normalizedKeyword: true, websiteId: true } })) add(t.normalizedKeyword, t.websiteId);
  for (const k of await db.workflowKeyword.findMany({ where: { status: { not: 'SKIPPED' } }, select: { normalizedKeyword: true, workflow: { select: { websiteId: true } } } })) add(k.normalizedKeyword, k.workflow.websiteId);
  for (const r of await db.campaignRow.findMany({ where: { status: { in: PLANNED_ROW }, campaign: { status: { not: 'CANCELLED' } } }, select: { normalizedKeyword: true, websiteId: true } })) add(r.normalizedKeyword, r.websiteId);
  for (const p of await db.linkTarget.findMany({ where: { status: 'ACTIVE', keyword: { not: null } }, select: { keyword: true, websiteId: true } })) add(normalizeKeyword(p.keyword ?? ''), p.websiteId);
  return map;
}

const usesOf = (usage: Map<string, Map<string, string>>, norm: string): KeywordUse[] => [...(usage.get(norm) ?? new Map<string, string>())].map(([websiteId, websiteName]) => ({ websiteId, websiteName })).sort((a, b) => a.websiteName.localeCompare(b.websiteName));

function toEntry(row: { id: string; keyword: string; secondaryKeywords: string; title: string | null; relatedDetails: string | null; source: string; createdAt: Date; normalizedKeyword: string }, usage: Map<string, Map<string, string>>): LibraryEntry {
  return {
    id: row.id,
    keyword: row.keyword,
    secondaryKeywords: parseJson<string[]>(row.secondaryKeywords, []),
    title: row.title,
    relatedDetails: row.relatedDetails,
    source: row.source === 'HISTORY' ? 'HISTORY' : 'MANUAL',
    createdAt: row.createdAt.toISOString(),
    usedOn: usesOf(usage, row.normalizedKeyword),
  };
}

/**
 * Fetch the keywords used before: articles, campaign lines and workflow keywords that are not in the library yet are
 * added (as “from your articles”). Entries already in the library are never changed. Returns how many were added.
 */
export async function syncKeywordHistory(): Promise<number> {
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
  return rows.length;
}

export const addKeywordsSchema = z.object({ text: z.string().max(5_000_000) });

/**
 * Add keywords in the owner's format (a sheet pasted with its header: Primary Keyword, Secondary Keywords, Title,
 * Related Details), or any format Bulk Campaigns reads. A keyword already in the library gets the new title and
 * related details, and its secondary keywords are merged.
 */
export async function addKeywords(raw: unknown): Promise<{ added: number; updated: number; skipped: { line: number; keyword: string; reason: string }[]; notes: string[] }> {
  const { text } = addKeywordsSchema.parse(raw);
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
    if (existing) {
      const merged = [...new Map([...parseJson<string[]>(existing.secondaryKeywords, []), ...secondary].map((s) => [normalizeKeyword(s), s])).values()].slice(0, MAX_SECONDARY_KEYWORDS);
      await db.keywordEntry.update({ where: { id: existing.id }, data: { keyword: row.keyword, secondaryKeywords: JSON.stringify(merged), title: row.exampleTitle ?? existing.title, relatedDetails: row.relatedDetails ?? existing.relatedDetails, source: 'MANUAL', removedAt: null } });
      updated++;
    } else {
      await db.keywordEntry.create({ data: { keyword: row.keyword, normalizedKeyword, secondaryKeywords: JSON.stringify(secondary.slice(0, MAX_SECONDARY_KEYWORDS)), title: row.exampleTitle, relatedDetails: row.relatedDetails, source: 'MANUAL' } });
      added++;
    }
  }
  if (trimmed) notes.push(`${trimmed} keyword(s) had more than ${MAX_SECONDARY_KEYWORDS} secondary keywords; the first ${MAX_SECONDARY_KEYWORDS} were kept.`);
  await audit('keywords.add', 'KeywordEntry', null, { added, updated, skipped: skipped.length });
  return { added, updated, skipped, notes };
}

export const listKeywordsSchema = z.object({
  q: z.string().max(200).optional(),
  websiteId: z.string().max(40).optional(),
  usage: z.enum(['all', 'unused', 'used']).default('all'),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

/**
 * The library, newest first, with the websites each keyword is used on. With a website: `unused` keeps the keywords
 * not used on it, `used` the ones used on it. Keywords used before are fetched first.
 */
export async function listKeywords(raw: unknown): Promise<{ rows: LibraryEntry[]; total: number; counts: { all: number; unused: number | null; used: number | null }; fetched: number }> {
  const input = listKeywordsSchema.parse(raw);
  const fetched = await syncKeywordHistory();
  const usage = await usageMap();
  const q = input.q?.trim().toLowerCase();
  const all = await db.keywordEntry.findMany({ where: { removedAt: null }, orderBy: [{ createdAt: 'desc' }, { keyword: 'asc' }] });
  const matches = q ? all.filter((k) => k.normalizedKeyword.includes(q) || (k.title ?? '').toLowerCase().includes(q) || (k.relatedDetails ?? '').toLowerCase().includes(q) || k.secondaryKeywords.toLowerCase().includes(q)) : all;
  const usedHere = (norm: string) => Boolean(input.websiteId && usage.get(norm)?.has(input.websiteId));
  const filtered = input.websiteId && input.usage !== 'all' ? matches.filter((k) => (input.usage === 'used' ? usedHere(k.normalizedKeyword) : !usedHere(k.normalizedKeyword))) : matches;
  const usedCount = input.websiteId ? matches.filter((k) => usedHere(k.normalizedKeyword)).length : null;
  return {
    rows: filtered.slice(input.offset, input.offset + input.limit).map((k) => toEntry(k, usage)),
    total: filtered.length,
    counts: { all: matches.length, used: usedCount, unused: usedCount === null ? null : matches.length - usedCount },
    fetched,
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

export const suggestKeywordsSchema = z.object({
  websiteId: z.string().min(1).max(40),
  count: z.coerce.number().int().min(1).max(500).default(10),
  /** Keywords already chosen (e.g. in the campaign's keyword box): not suggested again. */
  exclude: z.array(z.string().max(200)).max(5000).default([]),
});

/**
 * Random keywords from the library that are not used on this website (not an article there, not in its workflow,
 * not waiting in a campaign for it, not a published post of it). `available`: how many unused ones there are.
 */
export async function suggestKeywords(raw: unknown, random: () => number = Math.random): Promise<{ suggestions: LibraryEntry[]; available: number; websiteName: string }> {
  const input = suggestKeywordsSchema.parse(raw);
  const site = await db.website.findUnique({ where: { id: input.websiteId }, select: { name: true } });
  if (!site) throw new Error('Website not found.');
  await syncKeywordHistory();
  const usage = await usageMap();
  const exclude = new Set(input.exclude.map(normalizeKeyword));
  const candidates = (await db.keywordEntry.findMany({ where: { removedAt: null } })).filter((k) => !usage.get(k.normalizedKeyword)?.has(input.websiteId) && !exclude.has(k.normalizedKeyword));
  // A fair random pick (Fisher–Yates on the candidates).
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  return { suggestions: candidates.slice(0, input.count).map((k) => toEntry(k, usage)), available: candidates.length, websiteName: site.name };
}

/** The owner's sheet format, to put suggestions into a keyword box (Bulk Campaigns, Workflow) or copy them. */
export const SHEET_HEADER = ['Primary Keyword', 'Secondary Keywords', 'Title', 'Related Details'].join('\t');
