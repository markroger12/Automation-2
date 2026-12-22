/**
 * Reading a JSON object out of a ChatGPT answer.
 *
 * Owner report (2026-12-22): many Safe Bio articles failed at the fact check with “The fact check had no report (the
 * JSON block at the end)”, although ChatGPT had answered (7,000+ characters). ChatGPT shows a code block with a header
 * (the language and a “Copy code” button). The ChatGPT scripts up to 3.5.11 read that header as part of the code, so
 * the block began “jsonCopy code{…” and was not JSON. The research step only worked because it also looked for the
 * outermost “{ … }” in the whole answer.
 *
 * This reader accepts what any version of the scripts sends: a clean ```json block, a block with the header text before
 * the “{”, or JSON written as plain text with no block at all.
 */

export interface JsonHit {
  value: Record<string, unknown>;
  /** Where the JSON (with its code fence, when it had one) starts and ends in the answer. */
  start: number;
  end: number;
}

/** A fenced code block: its language (often empty) and body. */
const FENCE = /```([\w#+.-]*)[ \t]*\n([\s\S]*?)\n?[ \t]*```/g;

/**
 * As written first; then without trailing commas; then with typographic quotes used as JSON quotes. (A quote in a fact
 * may contain “ ” as text, so they are replaced only when nothing else parses.)
 */
const REPAIRS = [(c: string) => c, (c: string) => c.replace(/,\s*([}\]])/g, '$1'), (c: string) => c.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"')];

function parseLoose(candidate: string): Record<string, unknown> | null {
  for (const repair of REPAIRS) {
    try {
      const v: unknown = JSON.parse(repair(candidate));
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
      return null;
    } catch {
      /* try the next repair */
    }
  }
  return null;
}

/**
 * A code block's body without the header ChatGPT shows above the code (“json”, “Copy code”, “Copy”, “Edit”), which
 * older scripts read as text: everything before the first “{” when that is only a short label.
 */
export function codeBody(body: string): string {
  const i = body.indexOf('{');
  if (i <= 0) return body;
  const head = body.slice(0, i);
  return head.length <= 40 && /^[\s\w#+.-]*$/.test(head) ? body.slice(i) : body;
}

/** The candidates inside one code block: the body, then the part from its first “{” to its last “}”. */
function blockCandidates(body: string): string[] {
  const clean = codeBody(body).trim();
  const a = clean.indexOf('{');
  const b = clean.lastIndexOf('}');
  return [clean, a >= 0 && b > a ? clean.slice(a, b + 1) : ''].filter(Boolean);
}

/**
 * The JSON object in an answer that `accept` recognises. Code blocks first (the last one first with `last`, for a
 * report asked for at the very end); then JSON written as text: each “{” from the end, up to one of the last few “}”.
 */
export function findJsonObject(text: string, accept: (value: Record<string, unknown>) => boolean, opts: { last?: boolean } = {}): JsonHit | null {
  const blocks = [...text.matchAll(FENCE)];
  if (opts.last) blocks.reverse();
  for (const m of blocks) {
    for (const c of blockCandidates(m[2])) {
      const value = parseLoose(c);
      if (value && accept(value)) return { value, start: m.index!, end: m.index! + m[0].length };
    }
  }
  // No readable code block: the JSON as text. Up to 5 closing braces from the end (a sentence after the JSON may
  // contain one), and for each the opening braces before it, nearest first, so the outermost object parses last.
  const closes: number[] = [];
  for (let j = text.lastIndexOf('}'); j >= 0 && closes.length < 5; j = j > 0 ? text.lastIndexOf('}', j - 1) : -1) closes.push(j);
  for (const close of closes) {
    let tries = 0;
    for (let i = text.lastIndexOf('{', close); i >= 0 && tries < 400; tries++) {
      const value = parseLoose(text.slice(i, close + 1));
      if (value && accept(value)) return { value, start: i, end: close + 1 };
      if (i === 0) break;
      i = text.lastIndexOf('{', i - 1);
    }
  }
  return null;
}

/** Lines the code block's header leaves behind when the scripts read it as text (“json”, “Copy code”, “Edit”). */
const LABEL_LINE = /^\s*(?:json|javascript|markdown|md|text|plaintext|code|copy(?: code)?|edit|kopieren|code kopieren|bearbeiten)\s*$/i;

/** The text without header lines left at its end (after the JSON was cut out). */
export function trimLabelLines(text: string): string {
  const lines = text.replace(/\s+$/, '').split('\n');
  while (lines.length && (LABEL_LINE.test(lines[lines.length - 1]) || !lines[lines.length - 1].trim())) lines.pop();
  return lines.join('\n').trim();
}

/**
 * The article, when ChatGPT put all of it in one code block (```markdown …```): the block's body. Only when the block
 * holds most of the text and starts like the answer format asks (“SEO Title:” or a heading).
 */
export function unwrapArticle(text: string): string {
  const t = text.trim();
  for (const m of t.matchAll(FENCE)) {
    if (m[0].length < t.length * 0.6) continue;
    const body = m[2].replace(/^(?:markdown|md|text|plaintext)?\s*(?:copy code|copy)?\s*(?:edit)?/i, '').trim();
    if (/^(?:SEO[ -]Title|#)/i.test(body)) return `${t.slice(0, m.index!)}${body}${t.slice(m.index! + m[0].length)}`.trim();
  }
  return t;
}
