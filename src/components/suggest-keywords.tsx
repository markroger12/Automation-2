'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Library, Shuffle } from 'lucide-react';
import { api } from '@/lib/client/api';
import type { KeywordKind, LibraryEntry, SuggestResult } from '@/lib/keywords/library';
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
const LANGUAGE_NAME: Record<SuggestResult['language'], string> = { en: 'English', de: 'German' };
/** The last Celebrity / Tigram split, so the window opens with it next time. */
const MIX_KEY = 'bas:keyword-mix';
type Mix = Record<KeywordKind, number>;
const clampCount = (v: string, min: number) => Math.max(min, Math.min(500, Math.floor(Number(v)) || 0));

function savedMix(count: number): Mix {
  try {
    const m = JSON.parse(localStorage.getItem(MIX_KEY) ?? 'null') as Mix | null;
    if (m && Number.isInteger(m.PERSON) && Number.isInteger(m.GENERAL) && m.PERSON + m.GENERAL >= 1) return { PERSON: m.PERSON, GENERAL: m.GENERAL };
  } catch {
    /* none saved */
  }
  return { PERSON: Math.ceil(count / 2), GENERAL: Math.floor(count / 2) };
}

export function SuggestKeywordsButton({ websiteId, single, exclude = [], onUse, disabled, kind }: { websiteId: string; single?: boolean; exclude?: string[]; onUse: (entries: LibraryEntry[]) => void; disabled?: boolean; /** The type the writer needs (the window starts on it); `ANY`: both, how many of each. */ kind?: KeywordKind | 'ANY' }) {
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

function SuggestKeywordsDialog({ websiteId, single, exclude, initialKind, onClose, onUse }: { websiteId: string; single?: boolean; exclude: string[]; initialKind: KeywordKind | 'ANY'; onClose: () => void; onUse: (entries: LibraryEntry[]) => void }) {
  const toast = useToast();
  const [count, setCount] = useState(single ? 5 : 10);
  // Owner request 2026-12-28: Celebrity and Tigram keywords apart; always in the website's language.
  const [kind, setKind] = useState<KeywordKind | 'ANY'>(initialKind);
  // Owner request 2026-12-29: with “Both”, how many Celebrity and how many Tigram keywords (not in Single Article).
  const [mix, setMix] = useState<Mix>(() => savedMix(single ? 5 : 10));
  const split = kind === 'ANY' && !single;
  const [data, setData] = useState<SuggestResult | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(
    async (n: number, k: KeywordKind | 'ANY', m: Mix) => {
      const mine = ++seq.current;
      setBusy(true);
      try {
        const useMix = k === 'ANY' && !single;
        const res = await api<SuggestResult>('/api/keywords/suggest', { body: { websiteId, count: n, exclude, kind: k, ...(useMix ? { mix: m } : {}) } });
        if (mine !== seq.current) return; // a newer choice is loading
        setData(res);
        setChosen(new Set(single ? [] : res.suggestions.map((s) => s.id)));
      } catch (e) {
        if (mine === seq.current) toast('error', (e as Error).message);
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    },
    [websiteId, exclude, single, toast],
  );

  // On opening and on a type button at once; shortly after a number is typed (typing “25” loads once).
  const shownFor = useRef<KeywordKind | 'ANY' | null>(null);
  useEffect(() => {
    if (split && mix.PERSON + mix.GENERAL < 1) return;
    const t = window.setTimeout(
      () => {
        shownFor.current = kind;
        void load(count, kind, mix);
      },
      shownFor.current === kind ? 350 : 0,
    );
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, kind, mix.PERSON, mix.GENERAL]);

  const changeMix = (k: KeywordKind, v: string) => {
    const next = { ...mix, [k]: clampCount(v, 0) };
    setMix(next);
    if (next.PERSON + next.GENERAL >= 1) {
      try {
        localStorage.setItem(MIX_KEY, JSON.stringify(next));
      } catch {
        /* not saved */
      }
    }
  };

  const picked = (data?.suggestions ?? []).filter((s) => chosen.has(s.id));
  const shown = data?.mix ? { PERSON: data.suggestions.filter((s) => s.kind === 'PERSON').length, GENERAL: data.suggestions.filter((s) => s.kind === 'GENERAL').length } : null;
  const short = data?.mix && shown ? (['PERSON', 'GENERAL'] as const).filter((k) => shown[k] < data.mix![k]) : [];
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
          {split ? (
            <>
              <Field label="Celebrity" htmlFor="kw-count-person" className="w-20">
                <Input id="kw-count-person" type="number" min={0} max={500} value={mix.PERSON} onChange={(e) => changeMix('PERSON', e.target.value)} />
              </Field>
              <Field label="Tigram" htmlFor="kw-count-general" className="w-20">
                <Input id="kw-count-general" type="number" min={0} max={500} value={mix.GENERAL} onChange={(e) => changeMix('GENERAL', e.target.value)} />
              </Field>
            </>
          ) : (
            <Field label="How many" htmlFor="kw-count" className="w-32">
              <Input id="kw-count" type="number" min={1} max={500} value={count} onChange={(e) => setCount(clampCount(e.target.value, 1))} />
            </Field>
          )}
          <div className="flex gap-1" role="group" aria-label="Keyword type">
            {(['PERSON', 'GENERAL', 'ANY'] as const).map((k) => (
              <Button key={k} variant={kind === k ? 'primary' : 'secondary'} aria-pressed={kind === k} onClick={() => setKind(k)} title={data ? `${data.byKind.PERSON + data.byKind.GENERAL} unused here: ${data.byKind.PERSON} celebrity, ${data.byKind.GENERAL} tigram` : undefined}>
                {KIND_LABEL[k]}
                {data ? <span className="text-xs opacity-70 tabular-nums">{k === 'ANY' ? data.byKind.PERSON + data.byKind.GENERAL : data.byKind[k]}</span> : null}
              </Button>
            ))}
          </div>
          <Button onClick={() => void load(count, kind, mix)} loading={busy} disabled={split && mix.PERSON + mix.GENERAL < 1}>
            <Shuffle className="h-4 w-4" /> {data ? 'Shuffle again' : 'Suggest'}
          </Button>
        </div>
        {split ? (
          <p className="text-muted text-xs" aria-live="polite">
            {mix.PERSON + mix.GENERAL < 1 ? (
              'Choose at least one keyword.'
            ) : (
              <>
                {plural(mix.PERSON + mix.GENERAL, 'keyword')} in total: {mix.PERSON} celebrity, then {mix.GENERAL} tigram. The numbers on the buttons are the unused keywords of each type.
              </>
            )}
          </p>
        ) : null}
        {data && short.length ? (
          <Alert tone="warning">
            {short.map((k) => `Only ${plural(shown![k], `unused ${KIND_LABEL[k].toLowerCase()} keyword`)} for this website, not ${data.mix![k]}`).join('; ')}. {short.length === 1 ? 'All of them are' : 'All are'} suggested; add more on the <Link className="link" href="/keywords">Keywords</Link> page.
          </Alert>
        ) : null}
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
                  {data?.kind === 'ANY' && s.kind ? <Chip tone={s.kind === 'PERSON' ? 'brand' : 'info'}>{KIND_LABEL[s.kind]}</Chip> : null}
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
