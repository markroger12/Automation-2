/**
 * Safe Bio Writer: the research dossier and the safety rules applied to it (owner request 2026-12-20, after the reports
 * “Survive Google by Publishing Fewer, Better Bios” and “Give ChatGPT Sources, Not Just Names”). Client-safe and pure.
 *
 * ChatGPT researches first and returns one JSON block. The app then decides, in code, what may be written:
 *  - a fact needs a real source address that is not a bio/net-worth/fan/forum farm;
 *  - birth, family, death and money facts need two confirmations or a primary source (own words, interview, memoir,
 *    obituary, official record); money facts only for public figures;
 *  - the article stops before any writing when the person is a child, a private person, not clearly identified,
 *    thinly sourced (fewer than 3 reliable sites), or has nothing new to say (no unique fact) — all but the child can
 *    be written anyway by the owner, with a reason.
 */

import { findJsonObject } from './json-block';

/** Headings of the optional facts table, the FAQs and the sources list, by website language. */
export const SAFE_HEADINGS = {
  en: { facts: 'Facts at a Glance', faq: 'Frequently Asked Questions', sources: 'Sources' },
  de: { facts: 'Steckbrief', faq: 'Häufig gestellte Fragen', sources: 'Quellen' },
} as const;
export const safeHeadings = (language: string) => (language === 'de' ? SAFE_HEADINGS.de : SAFE_HEADINGS.en);

export type PersonStatus = 'public-figure' | 'public-relative' | 'private' | 'minor' | 'unclear';
export type FactType = 'birth' | 'family' | 'death' | 'money' | 'career' | 'education' | 'appearance' | 'quote' | 'other';
export type Verdict = 'WRITE' | 'SHORT' | 'SKIP';

export interface DossierFact {
  fact: string;
  type: FactType;
  sourceUrl: string;
  outlet: string;
  date: string;
  sourceType: string;
  confirmations: number;
}

export interface Dossier {
  name: string;
  knownAs: string;
  relation: string;
  status: PersonStatus;
  statusReason: string;
  identityConfirmed: boolean;
  facts: DossierFact[];
  notDocumented: string[];
  conflicts: { topic: string; versions: { says: string; sourceUrl: string }[] }[];
  errorsElsewhere: { claim: string; where: string }[];
  newsHook: { text: string; date: string; sourceUrl: string } | null;
  uniqueFacts: string[];
  privacyFlags: string[];
  verdict: Verdict;
  verdictReason: string;
  /** How many web searches ChatGPT says it ran (research prompt v2); null when the answer does not say. */
  searchesRun: number | null;
}

export interface RejectedFact {
  fact: string;
  type: FactType;
  sourceUrl: string;
  reason: string;
}

const LEFT_OUT: Partial<Record<FactType, string>> = {
  birth: 'birth date / age (no reliable source)',
  family: 'some family details (no reliable source)',
  death: 'death details (no reliable source)',
  money: 'net worth / income (not reported reliably)',
};

/** Hosts that are never a source for a fact about a person: bio, age/height and net-worth farms, fan wikis, forums. */
const FARM_HOST = /net-?worth|wiki-?bio|bio-?wiki|celebsage|age-?wiki|celebheights|heightzone|marriedbiography|famousbirthdays|famousfix|whosdatedwho|starsunfolded|thecelebscloset|biographymask|bioandwiki|wealthygorilla|wikitia|everybodywiki|nicknamedb|celebsweek/i;
const FORUM_HOST = /(?:^|\.)(?:reddit\.com|quora\.com|answers\.com|ranker\.com|fandom\.com|wikia\.org|pinterest\.[a-z.]+)$/i;

/** Primary sources: one is enough for a high-impact fact. */
const PRIMARY = /\b(?:own|post|interview|memoir|autobiograph|obituar|official|record|court|press release|statement)/i;

/** The host of an address, without “www.”; null when it is not an http(s) address. */
export function sourceHost(url: string): string | null {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Why an address may not be used as a source, or null when it may. */
export function unreliableSource(url: string): string | null {
  const host = sourceHost(url);
  if (!host) return 'no real source address';
  if (FARM_HOST.test(host)) return `${host} is a bio/net-worth site (they copy each other; not a source)`;
  if (FORUM_HOST.test(host)) return `${host} is a forum or fan site (not a source)`;
  return null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function statusOf(raw: string): PersonStatus {
  const s = raw.toLowerCase();
  if (/minor|child|under 18|kind|minderjährig/.test(s)) return 'minor';
  if (/private|privat/.test(s)) return 'private';
  if (/relative|family|angehörig/.test(s)) return 'public-relative';
  if (/public|figure|celebrit|öffentlich/.test(s)) return 'public-figure';
  return 'unclear';
}

function typeOf(raw: string): FactType {
  const s = raw.toLowerCase();
  if (/birth|born|age|geburt|alter/.test(s)) return 'birth';
  if (/death|died|tod|gestorben/.test(s)) return 'death';
  if (/money|net|worth|salary|income|vermögen|gehalt/.test(s)) return 'money';
  if (/family|spouse|partner|child|parent|sibling|marri|famil|ehe|kind/.test(s)) return 'family';
  if (/quote|zitat|said|told/.test(s)) return 'quote';
  if (/career|job|work|beruf|karriere/.test(s)) return 'career';
  if (/educat|school|universit|ausbildung/.test(s)) return 'education';
  if (/appear|tv|show|book|podcast|auftritt/.test(s)) return 'appearance';
  return 'other';
}

/** The fact sheet is the JSON object with the person, the facts or the verdict. */
const isDossier = (v: Record<string, unknown>) => ['person', 'facts', 'verdict', 'identity_confirmed'].some((k) => k in v);

/** The JSON object in ChatGPT's answer: a ```json block (also with its header read into it), else JSON as text. */
function jsonIn(text: string): unknown {
  return findJsonObject(text, isDossier)?.value ?? null;
}

/** Read the RESEARCH_DOSSIER answer; null when it holds no usable JSON. */
export function parseDossier(text: string): Dossier | null {
  const raw = jsonIn(text) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object') return null;
  const person = (raw.person && typeof raw.person === 'object' ? raw.person : {}) as Record<string, unknown>;
  const facts = list(raw.facts)
    .map((f) => f as Record<string, unknown>)
    .map((f) => ({
      fact: str(f.fact ?? f.claim),
      type: typeOf(str(f.type)),
      sourceUrl: str(f.source_url ?? f.sourceUrl ?? f.url),
      outlet: str(f.outlet),
      date: str(f.date),
      sourceType: str(f.source_type ?? f.sourceType),
      confirmations: Math.max(1, Number(f.confirmations ?? f.independent_confirmations ?? 1) || 1),
    }))
    .filter((f) => f.fact);
  const verdictRaw = str(raw.verdict).toUpperCase();
  const verdict: Verdict = verdictRaw.startsWith('WRITE') ? 'WRITE' : verdictRaw.startsWith('SHORT') ? 'SHORT' : 'SKIP';
  const hook = raw.news_hook && typeof raw.news_hook === 'object' ? (raw.news_hook as Record<string, unknown>) : null;
  return {
    name: str(person.name),
    knownAs: str(person.known_as ?? person.knownAs),
    relation: str(person.relation),
    status: statusOf(str(person.status)),
    statusReason: str(person.status_reason ?? person.statusReason),
    identityConfirmed: raw.identity_confirmed === true || str(raw.identity_confirmed).toLowerCase() === 'true',
    facts,
    notDocumented: list(raw.not_documented).map(str).filter(Boolean),
    conflicts: list(raw.conflicts)
      .map((c) => c as Record<string, unknown>)
      .map((c) => ({ topic: str(c.topic), versions: list(c.versions).map((v) => ({ says: str((v as Record<string, unknown>).says), sourceUrl: str((v as Record<string, unknown>).source_url) })) }))
      .filter((c) => c.topic),
    errorsElsewhere: list(raw.errors_elsewhere)
      .map((e) => e as Record<string, unknown>)
      .map((e) => ({ claim: str(e.claim), where: str(e.where) }))
      .filter((e) => e.claim),
    newsHook: hook && str(hook.text) ? { text: str(hook.text), date: str(hook.date), sourceUrl: str(hook.source_url) } : null,
    uniqueFacts: list(raw.unique_facts).map(str).filter(Boolean),
    privacyFlags: list(raw.privacy_flags).map(str).filter(Boolean),
    verdict,
    verdictReason: str(raw.verdict_reason),
    searchesRun: searchesRunOf(raw.searches_run ?? raw.searchesRun ?? raw.web_searches),
  };
}

function searchesRunOf(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/**
 * ChatGPT saying it did not (or could not) search the web. Owner report 2026-12-29: “SKIP — Temporary editorial hold
 * because the required six web searches and original source-page verification were not completed”.
 */
const NO_SEARCH_SAID: RegExp[] = [
  /\bsearch(?:es)?\b[^.\n]{0,80}?\b(?:were|was|have|has|had)\s+not\s+(?:yet\s+)?(?:been\s+)?(?:completed|done|run|performed|carried out|possible|available)/i,
  /\b(?:cannot|can't|can not|could not|couldn't|unable to|not able to|did not|didn't)\s+(?:browse|search the (?:web|internet)|search online|run (?:the |any )?(?:web )?search(?:es)?|perform (?:the |any )?(?:web )?search(?:es)?|access the (?:web|internet))/i,
  /\bwithout (?:web |internet |live )?(?:browsing|searching|search access|internet access|web access)\b/i,
  /\b(?:no|not have|don't have|do not have)\s+(?:access to )?(?:a |the )?(?:web |internet |live )?(?:browsing|search)\s+(?:tool|access|capabilit)/i,
  /\bweb search (?:is|was) (?:not available|unavailable|disabled|off)\b/i,
];

/** The sentence around a match, for the log (one line, at most 220 characters). */
function sentenceAround(text: string, index: number): string {
  const start = Math.max(text.lastIndexOf('.', index) + 1, text.lastIndexOf('\n', index) + 1, index - 160);
  const ends = ['.', '\n'].map((c) => text.indexOf(c, index)).filter((i) => i >= 0);
  const end = Math.min(ends.length ? Math.min(...ends) + 1 : text.length, index + 160);
  return text.slice(start, end).replace(/\s+/g, ' ').replace(/^[\s"'“]+|[\s"'”]+$/g, '').slice(0, 220);
}

/** A fact or other entry with a real web address (http/https). */
const hasUrl = (url: string): boolean => /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url);

/**
 * Did ChatGPT research without searching the web? The reason to research again, or null when it searched.
 * - “searches_run”: 0 (research prompt v2: ChatGPT answers so when it cannot search);
 * - it says so in the answer (and gave fewer than 3 facts with a source);
 * - an answer without “searches_run” (an owner-edited prompt) with no source address at all.
 * A real search that found little is not this: that is the research stop the owner decides on.
 */
export function noWebSearch(d: Dossier, text: string): string | null {
  if (d.searchesRun === 0) return 'ChatGPT said it ran no web search for this answer.';
  const sourced = d.facts.filter((f) => hasUrl(f.sourceUrl)).length;
  if (sourced < MIN_SOURCES) {
    for (const re of NO_SEARCH_SAID) {
      const m = re.exec(text);
      if (m) return `ChatGPT said it did not search the web (“${sentenceAround(text, m.index)}”).`;
    }
  }
  const anyUrl = sourced > 0 || d.conflicts.some((c) => c.versions.some((v) => hasUrl(v.sourceUrl))) || hasUrl(d.newsHook?.sourceUrl ?? '');
  if (d.searchesRun === null && !anyUrl) return 'ChatGPT gave no source page at all, so it most likely did not search the web.';
  return null;
}

export interface GateResult {
  /** The facts the article may use. */
  usable: DossierFact[];
  rejected: RejectedFact[];
  /** Different reliable websites behind the usable facts. */
  sources: string[];
  /** Reasons not to write the article; empty: write it. */
  stops: string[];
  /** A child: never written, whatever the owner chooses. */
  minor: boolean;
  /** No fact with a source: nothing to write from, whatever the owner chooses (ChatGPT would refuse or invent). */
  empty: boolean;
  notes: string[];
}

const HIGH_IMPACT: FactType[] = ['birth', 'family', 'death', 'money'];
export const MIN_SOURCES = 3;
/** The stop when not one fact has a source (the owner's “write anyway” cannot lift it). */
export const NO_FACTS_STOP = 'The research has no fact with a source, so there is nothing to write the article from.';

/** The code's decision on a dossier: which facts may be used, and whether the article may be written. */
export function applySafeGates(d: Dossier): GateResult {
  const usable: DossierFact[] = [];
  const rejected: RejectedFact[] = [];
  const notes: string[] = [];
  for (const f of d.facts) {
    const bad = unreliableSource(f.sourceUrl);
    if (bad) rejected.push({ fact: f.fact, type: f.type, sourceUrl: f.sourceUrl, reason: bad });
    else if (f.type === 'money' && d.status !== 'public-figure') rejected.push({ fact: f.fact, type: f.type, sourceUrl: f.sourceUrl, reason: 'money facts only for public figures in their own right' });
    else if (HIGH_IMPACT.includes(f.type) && f.confirmations < 2 && !PRIMARY.test(f.sourceType)) rejected.push({ fact: f.fact, type: f.type, sourceUrl: f.sourceUrl, reason: 'a birth, family, death or money fact needs a second source or a primary one (own words, interview, memoir, obituary, record)' });
    else usable.push(f);
  }
  const sources = [...new Set(usable.map((f) => sourceHost(f.sourceUrl)!).filter(Boolean))];
  const stops: string[] = [];
  const minor = d.status === 'minor';
  if (minor) stops.push(`${d.name || 'This person'} is a child (under 18). The Safe Bio Writer does not write about children.`);
  if (d.status === 'private') stops.push(`${d.name || 'This person'} is a private person${d.statusReason ? ` (${d.statusReason})` : ''}: no public role of their own.`);
  if (!d.identityConfirmed) stops.push('The sources do not clearly confirm who this is (or the family relation).');
  if (d.verdict === 'SKIP') stops.push(`ChatGPT's research verdict: SKIP${d.verdictReason ? ` — ${d.verdictReason}` : ''}.`);
  else if (d.verdict === 'SHORT') stops.push(`ChatGPT's research verdict: SHORT — enough only for a short page or a section in a family article${d.verdictReason ? ` (${d.verdictReason})` : ''}.`);
  if (sources.length < MIN_SOURCES) stops.push(`Only ${sources.length} reliable source website(s) (at least ${MIN_SOURCES} needed): too thin for a useful article.`);
  if (!d.uniqueFacts.length) stops.push('Nothing new: the research found no fact, quote or timeline that typical pages about this person lack.');
  // First: the one stop the owner's “write anyway” cannot lift.
  const empty = !usable.length;
  if (empty) stops.unshift(NO_FACTS_STOP);
  if (rejected.length) notes.push(`${rejected.length} fact(s) left out: no reliable or no second source.`);
  return { usable, rejected, sources, stops, minor, empty, notes };
}

/** The facts the article may use, as the JSON the ARTICLE and FACT_CHECK prompts get. */
export function dossierForPrompt(d: Dossier, g: GateResult): string {
  return JSON.stringify(
    {
      person: { name: d.name, known_as: d.knownAs, relation: d.relation, status: d.status },
      facts: g.usable.map((f) => ({ fact: f.fact, type: f.type, source_url: f.sourceUrl, outlet: f.outlet, date: f.date })),
      // What was left out is named by its kind only: the unsourced value itself (a net worth, a date) never reaches the
      // writing prompts, so it cannot slip back into the article.
      not_documented: [...new Set([...d.notDocumented, ...g.rejected.map((r) => LEFT_OUT[r.type] ?? 'some details (no reliable source)')])].slice(0, 30),
      conflicts: d.conflicts,
      errors_elsewhere: d.errorsElsewhere,
      news_hook: d.newsHook,
      unique_facts: d.uniqueFacts,
    },
    null,
    1,
  );
}

const TITLE_CLAIMS: { re: RegExp; needs: FactType[]; what: string }[] = [
  { re: /net\s*worth|vermögen|reich|rich|salary|gehalt/i, needs: ['money'], what: 'net worth' },
  { re: /\b(?:age|how old|born|wie alt|alter|geboren|geburtstag|birthday)\b/i, needs: ['birth'], what: 'age' },
  { re: /\b(?:husband|wife|spouse|married|marriage|wedding|ehemann|ehefrau|verheiratet|hochzeit|partner(?:in)?)\b/i, needs: ['family'], what: 'marriage' },
  { re: /\b(?:kids|children|son|daughter|kinder|sohn|tochter)\b/i, needs: ['family'], what: 'children' },
];

/** A title that promises something the research did not confirm (e.g. “Net Worth” without a sourced figure). */
export function titleOverpromises(title: string, usable: DossierFact[]): string | null {
  for (const c of TITLE_CLAIMS) {
    if (c.re.test(title) && !usable.some((f) => c.needs.includes(f.type))) return c.what;
  }
  return null;
}
