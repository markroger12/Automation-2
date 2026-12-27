'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Library, Shuffle } from 'lucide-react';
import { api } from '@/lib/client/api';
import type { KeywordKind, KeywordLanguage, LibraryEntry } from '@/lib/keywords/library';
import { isCelebrityModule } from '@/lib/domain';
import { Button, Modal, useToast } from './client';
import { Field, Input } from './form';
import { Alert, Chip, plural } from './ui';

/** Suggestions chosen on the Keywords page open in a new Bulk Campaign (session storage, read once). */
export const CAMPAIGN_PREFILL_KEY = 'bas:campaign-prefill';

/** The owner's sheet header (Primary Keyword, Secondary Keywords, Title, Related Details). */
export const SHEET_HEADER = 'Primary Keyword\tSecondary Keywords\tTitle\tRelated Details';

const cell = (s: string | null | undefined) => (s ?? '').replace(/[\t\n]+/g, ' ').trim();

/** Keywords as rows of the owner's sheet (tab-separated, as pasted from a spreadsheet). */
export function toSheetRows(entries: LibraryEntry[]): string[] {
  return entries.map((e) => [cell(e.keyword), cell(e.secondaryKeywords.join(',')), cell(e.title), cell(e.relatedDetails)].join('\t'));
}

/**
 * Put keywords into a keyword box (Bulk Campaigns, Workflow → Add keywords): an empty box gets the owner's sheet with
 * its header; a box already in that sheet format, or with one keyword (or “keyword | secondary | title”) per line,
 * gets the new ones added in the same format. Other formats (a CSV with other columns) cannot be mixed: `null`.
 */
export function addToKeywordBox(text: string, entries: LibraryEntry[]): string | null {
  const trimmed = text.replace(/\s+$/, '');
  if (!trimmed.trim()) return `${SHEET_HEADER}\n${toSheetRows(entries).join('\n')}`;
  const first = trimmed.split('\n').find((l) => l.trim()) ?? '';
  if (first.toLowerCase().replace(/\s+/g, ' ').trim() === SHEET_HEADER.toLowerCase().replace(/\s+/g, ' ')) return `${trimmed}\n${toSheetRows(entries).join('\n')}`;
  const lines = trimmed.split('\n').filter((l) => l.trim());
  // One keyword per line, or “keyword | secondary | title” lines (a CSV line has commas without “|”).
  if (lines.every((l) => !l.includes('\t') && (l.includes('|') || !l.includes(',')))) {
    return `${trimmed}\n${entries.map((e) => [cell(e.keyword), e.secondaryKeywords.map(cell).join(', '), cell(e.title), cell(e.relatedDetails)].join(' | ').replace(/( \| )+$/, '')).join('\n')}`;
  }
  return null;
}

/** The keywords already in a keyword box (the first column of each line), so they are not suggested again. */
export function keywordsInBox(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.split(/\t|\|/)[0].replace(/^"|"$/g, '').trim())
    .filter((k) => k && !/^(primary keyword|keyword|keywords)$/i.test(k));
}

/** Put suggested keywords into a keyword box; another table format is replaced only after the owner agrees. */
export function fillKeywordBox(text: string, entries: LibraryEntry[], setText: (t: string) => void): void {
  const next = addToKeywordBox(text, entries);
  if (next !== null) setText(next);
  else if (window.confirm('The keyword box holds a table in another format, which cannot be mixed with your keyword sheet. Replace its text with the suggested keywords?')) setText(addToKeywordBox('', entries)!);
}

/**
 * “Suggest from Keywords” (owner request 2026-12-27): random keywords from the library that are not used on this
 * website yet, as many as the owner chooses. `single`: Single Article (pick one).
 */
/** The keyword type that fits a writer: people for the celebrity writers, topics for Tigram; none for “automatic”. */
export function kindForWriter(moduleKey: string | null | undefined): KeywordKind | undefined {
  if (!moduleKey || moduleKey === 'AUTO') return undefined;
  return isCelebrityModule(moduleKey) ? 'PERSON' : 'GENERAL';
}

const KIND_LABEL: Record<KeywordKind | 'ANY', string> = { PERSON: 'Celebrity', GENERAL: 'Tigram', ANY: 'Both' };
const LANGUAGE_NAME: Record<KeywordLanguage, string> = { en: 'English', de: 'German' };

export function SuggestKeywordsButton({ websiteId, single, exclude = [], onUse, disabled, kind }: { websiteId: string; single?: boolean; exclude?: string[]; onUse: (entries: LibraryEntry[]) => void; disabled?: boolean; /** The type the writer needs (the window starts on it). */ kind?: KeywordKind }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} disabled={disabled || !websiteId} title={websiteId ? 'Random keywords from your Keywords library that are not used on this website yet' : 'Choose a website first'}>
        <Library className="h-4 w-4" /> {single ? 'Suggest a keyword' : 'Suggest from Keywords'}
      </Button>
      {open ? <SuggestKeywordsDialog websiteId={websiteId} single={single} exclude={exclude} initialKind={kind ?? 'PERSON'} onClose={() => setOpen(false)} onUse={(e) => { onUse(e); setOpen(false); }} /> : null}
    </>
  );
}

type Suggestions = { suggestions: LibraryEntry[]; available: number; websiteName: string; language: KeywordLanguage; kind: KeywordKind | 'ANY'; unconfirmed: number };

function SuggestKeywordsDialog({ websiteId, single, exclude, initialKind, onClose, onUse }: { websiteId: string; single?: boolean; exclude: string[]; initialKind: KeywordKind; onClose: () => void; onUse: (entries: LibraryEntry[]) => void }) {
  const toast = useToast();
  const [count, setCount] = useState(single ? 5 : 10);
  // Owner request 2026-12-28: Celebrity and Tigram keywords apart; always in the website's language.
  const [kind, setKind] = useState<KeywordKind | 'ANY'>(initialKind);
  const [data, setData] = useState<Suggestions | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (n: number, k: KeywordKind | 'ANY' = kind) => {
      setBusy(true);
      try {
        const res = await api<Suggestions>('/api/keywords/suggest', { body: { websiteId, count: n, exclude, kind: k } });
        setData(res);
        setChosen(new Set(single ? [] : res.suggestions.map((s) => s.id)));
      } catch (e) {
        toast('error', (e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [websiteId, exclude, single, toast, kind],
  );

  useEffect(() => {
    void load(count);
    // Only when the window opens; “Suggest” and “Shuffle again” load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const picked = (data?.suggestions ?? []).filter((s) => chosen.has(s.id));
  return (
    <Modal
      open
      onClose={onClose}
      width={720}
      title={single ? 'Suggest a keyword from your library' : 'Suggest keywords from your library'}
      description={data ? `${plural(data.available, `${LANGUAGE_NAME[data.language]}${data.kind === 'ANY' ? '' : ` ${KIND_LABEL[data.kind].toLowerCase()}`} keyword`)} in your library ${data.available === 1 ? 'is' : 'are'} not used on ${data.websiteName} yet (only keywords in the website's language). A keyword used there is never suggested again.` : 'Random keywords that are not used on this website yet.'}
      footer={
        <>
          <Link href="/keywords" className="text-sm link mr-auto">
            Open Keywords →
          </Link>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {single ? null : (
            <Button variant="primary" disabled={!picked.length} onClick={() => onUse(picked)}>
              Add {plural(picked.length, 'keyword')}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="How many" htmlFor="kw-count" className="w-32">
            <Input id="kw-count" type="number" min={1} max={500} value={count} onChange={(e) => setCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
          </Field>
          <div className="flex gap-1" role="group" aria-label="Keyword type">
            {(['PERSON', 'GENERAL', 'ANY'] as const).map((k) => (
              <Button
                key={k}
                variant={kind === k ? 'primary' : 'secondary'}
                aria-pressed={kind === k}
                onClick={() => {
                  setKind(k);
                  void load(count, k);
                }}
              >
                {KIND_LABEL[k]}
              </Button>
            ))}
          </div>
          <Button onClick={() => void load(count)} loading={busy}>
            <Shuffle className="h-4 w-4" /> {data ? 'Shuffle again' : 'Suggest'}
          </Button>
        </div>
        {data && data.unconfirmed > 0 ? (
          <p className="text-muted text-xs">
            {plural(data.unconfirmed, 'keyword')} {data.unconfirmed === 1 ? 'is' : 'are'} not suggested yet: ChatGPT is still checking {data.unconfirmed === 1 ? 'its' : 'their'} language and type, or could not tell. Only confirmed keywords are suggested; you can set them on the <Link className="link" href="/keywords">Keywords</Link> page.
          </p>
        ) : null}
        {data && data.available === 0 ? (
          <Alert tone="warning">
            No unused {LANGUAGE_NAME[data.language]} {data.kind === 'ANY' ? '' : KIND_LABEL[data.kind].toLowerCase()} keyword for this website in your library. Try another type, or add keywords on the <Link className="link" href="/keywords">Keywords</Link> page.
          </Alert>
        ) : null}
        <ul className="divide-y divide-[var(--border)] rounded-lg border" aria-busy={busy}>
          {(data?.suggestions ?? []).map((s) => (
            <li key={s.id} className="flex items-start gap-3 px-3 py-2">
              {single ? null : (
                <input
                  type="checkbox"
                  className="mt-1"
                  aria-label={`Use ${s.keyword}`}
                  checked={chosen.has(s.id)}
                  onChange={() =>
                    setChosen((c) => {
                      const n = new Set(c);
                      if (n.has(s.id)) n.delete(s.id);
                      else n.add(s.id);
                      return n;
                    })
                  }
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium">{s.keyword}</div>
                {s.title ? <div className="text-muted text-xs">{s.title}</div> : null}
                <div className="mt-1 flex flex-wrap gap-1 text-xs">
                  {s.relatedDetails ? <Chip tone="brand">{s.relatedDetails}</Chip> : null}
                  <Chip>{plural(s.secondaryKeywords.length, 'secondary keyword')}</Chip>
                  {s.usedOn.length ? <Chip title="Used on these other websites">used on {s.usedOn.map((u) => u.websiteName).join(', ')}</Chip> : null}
                </div>
              </div>
              {single ? (
                <Button size="sm" variant="primary" onClick={() => onUse([s])}>
                  Use
                </Button>
              ) : null}
            </li>
          ))}
          {data && !data.suggestions.length && data.available > 0 ? <li className="text-muted px-3 py-2 text-sm">Nothing to suggest.</li> : null}
          {!data ? <li className="text-muted px-3 py-2 text-sm">Choosing keywords…</li> : null}
        </ul>
      </div>
    </Modal>
  );
}
