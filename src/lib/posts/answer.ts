import { cleanModelMarkdown } from '@/lib/content/markdown';
import { parseLinkCandidates } from '@/lib/links/verify';

/**
 * ChatGPT's answer to the POST_UPDATE prompt (prompt-defaults.ts): sections between marker lines
 *
 *   ===TITLE===  ===META_DESCRIPTION===  ===CHANGES===  ===SOURCES===  ===LINKS===  ===ARTICLE===  ===END===
 *
 * Marker lines are found also when ChatGPT bolds them or puts spaces in them. ===LINKS=== (prompt v2, 2026-12-05) is
 * optional: answers to an earlier or the owner's own prompt have none.
 */
export interface LinkProposals {
  /** A newer address for one of the article's links (`L3 | https://…`), by the link's number. */
  replace: { n: number; url: string }[];
  /** A new source link on words of the article (`exact words | https://…`). */
  add: { phrase: string; url: string }[];
}

export interface UpdateAnswer {
  title: string | null;
  metaDescription: string | null;
  changes: string[];
  /** ChatGPT says nothing needed to change. */
  noChanges: boolean;
  sources: { url: string; note: string }[];
  links: LinkProposals;
  article: string;
}

const SECTIONS = ['TITLE', 'META_DESCRIPTION', 'CHANGES', 'SOURCES', 'LINKS', 'ARTICLE', 'END'] as const;
type Section = (typeof SECTIONS)[number];
const MARKER = /^\s*[*_`#>\s]*={3,}\s*([A-Z][A-Z _]*[A-Z])\s*={3,}[*_`\s]*$/;

const bullet = (line: string) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();

/** The ===LINKS=== lines: `L3 | url` replaces link 3, `words | url` adds a link; “None” and anything else is ignored. */
export function parseLinkProposals(lines: string[]): LinkProposals {
  const out: LinkProposals = { replace: [], add: [] };
  const text = lines
    .map(bullet)
    .filter((l) => l.includes('|'))
    .map((l) => (/^\**\s*LINK\s*:/i.test(l) ? l : `LINK: ${l}`))
    .join('\n');
  for (const c of parseLinkCandidates(text)) {
    const n = /^\{?L(\d{1,3})\}?$/i.exec(c.phrase.replace(/[`*]/g, '').trim());
    if (n) {
      if (!out.replace.some((r) => r.n === Number(n[1]))) out.replace.push({ n: Number(n[1]), url: c.url });
    } else out.add.push({ phrase: c.phrase.replace(/[`*]/g, '').trim(), url: c.url });
  }
  return out;
}

export function parseUpdateAnswer(text: string): UpdateAnswer | { error: string } {
  const parts = new Map<Section, string[]>();
  let current: Section | null = null;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = MARKER.exec(line);
    const name = m ? (m[1].replace(/\s+/g, '_') as Section) : null;
    if (name && SECTIONS.includes(name)) {
      current = name;
      if (!parts.has(name)) parts.set(name, []);
      continue;
    }
    if (current && current !== 'END') parts.get(current)!.push(line);
  }
  if (!parts.has('ARTICLE')) return { error: 'ChatGPT’s answer has no ===ARTICLE=== part (it did not follow the answer format).' };
  const article = cleanModelMarkdown((parts.get('ARTICLE') ?? []).join('\n'));
  if (!article.trim()) return { error: 'ChatGPT’s answer has an empty article.' };
  const one = (s: Section) => {
    const v = (parts.get(s) ?? []).map((l) => l.trim()).filter(Boolean).join(' ').replace(/^["“]|["”]$/g, '').trim();
    return v || null;
  };
  const changes = (parts.get('CHANGES') ?? []).map(bullet).filter(Boolean);
  const sources = (parts.get('SOURCES') ?? [])
    .map(bullet)
    .map((l) => {
      const url = /(https?:\/\/[^\s)<>\]]+)/.exec(l)?.[1]?.replace(/[.,;]+$/, '');
      const note = l
        .replace(/\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/<?https?:\/\/[^\s)<>\]]+>?/g, '')
        .replace(/^[\s—–:\-()[\]]+|[\s—–:\-()[\]]+$/g, '')
        .trim();
      return url ? { url, note } : null;
    })
    .filter((s): s is { url: string; note: string } => Boolean(s));
  return {
    title: one('TITLE')?.replace(/^#+\s*/, '') ?? null,
    metaDescription: one('META_DESCRIPTION'),
    changes,
    noChanges: changes.length > 0 && changes.every((c) => /^(no changes? (were )?needed|nothing (needed|to change)|keine änderungen)/i.test(c)),
    sources,
    links: parseLinkProposals(parts.get('LINKS') ?? []),
    article,
  };
}
