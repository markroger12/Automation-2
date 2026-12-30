'use client';

import { useState } from 'react';
import { ArrowRight, CircleHelp, Library, LoaderCircle, Sparkles, Trash2 } from 'lucide-react';
import type { KeywordKind, KeywordLanguage, LibraryEntry } from '@/lib/keywords/library';
import type { Tone } from '@/lib/tasks/board-view';
import { Button, Modal } from '@/components/client';
import { Pagination } from '@/components/data-table';
import { EmptyState, cx, formatDateTime, plural } from '@/components/ui';
import { SiteIcon } from '@/components/site-icon';
import { SummaryCard } from '@/components/summary-card';
import { BoardSplit, PanelFacts, PanelFoot, PanelHead, PanelList, StatusDot, useRowChoice, useWide } from '@/components/board-layout';

export type Usage = 'all' | 'unused' | 'used';
export type CheckState = 'all' | 'sure' | 'checking' | 'unsure';
export interface Listing {
  rows: LibraryEntry[];
  total: number;
  counts: { all: number; unused: number | null; used: number | null };
  fetched: number;
  checking: number;
  unsure: number;
}
export type InfoChange = { language?: KeywordLanguage; kind?: KeywordKind };

/** Why a keyword is German when it is used on a German website (owner request 2026-12-30). */
export const GERMAN_SITE_TIP = 'Used on a German website, so it is always German: never listed or suggested as English.';

/** A keyword's check, as a dot and a word. */
export function checkState(r: LibraryEntry): { label: string; tone: Tone; tip: string } {
  if (r.checking) return { label: 'Checking', tone: 'blue', tip: 'Its language and type are guessed; ChatGPT confirms them before it is suggested.' };
  if (r.unsure) return { label: 'Unsure: set it', tone: 'red', tip: 'ChatGPT could not tell; set the language and type.' };
  if (!r.sure) return { label: 'Not checked yet', tone: 'gray', tip: 'Guessed; ChatGPT checks it soon.' };
  return { label: 'Confirmed', tone: 'green', tip: 'Language and type confirmed: it can be suggested.' };
}

/** The page's live line under its title. */
export function keywordsLine(data: Listing | null, filtered: boolean): string {
  if (!data) return 'Loading…';
  return [`${plural(data.counts.all, 'keyword')}${filtered ? ' match' : ''}`, data.checking ? `${data.checking} being checked` : '', data.unsure ? `${data.unsure} to set` : ''].filter(Boolean).join(' · ');
}

/**
 * Keywords in the New UI (owner request 2026-12-30, “har page ka ui set krde”): cards, the library as the Article
 * Queue's list, the chosen keyword's details and buttons in a panel on the right. Adding and suggesting open in a window.
 */
export function KeywordBoard(props: {
  data: Listing | null;
  error: string | null;
  sites: { id: string; name: string }[];
  websiteId: string;
  usage: Usage;
  status: CheckState;
  filtered: boolean;
  onUsage: (u: Usage) => void;
  onStatus: (s: CheckState) => void;
  onClear: () => void;
  selected: Set<string>;
  setSelected: (s: Set<string>) => void;
  onSetInfo: (change: InfoChange, ids: string[]) => Promise<void>;
  onRemove: (ids: string[]) => void;
  onAdd: () => void;
  onSuggest: () => void;
  page: number;
  pageSize: number;
  onPage: (p: number) => void;
  onPageSize: (n: number) => void;
}) {
  const { data, error, sites, websiteId, usage, status, selected, setSelected } = props;
  const rows = data?.rows ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const wide = useWide();
  const open = (r: LibraryEntry) => {
    setChosen(r.id);
    if (!wide) setSheet(true);
  };
  const { box, onKeyDown, rowProps } = useRowChoice(rows, chosen, setChosen, open);
  const current = rows.find((r) => r.id === chosen) ?? null;
  const siteName = sites.find((s) => s.id === websiteId)?.name ?? '';
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setSelected(n);
  };
  const panel = current ? <KeywordPanel r={current} websiteId={websiteId} onSetInfo={props.onSetInfo} onRemove={props.onRemove} /> : <p className="text-muted p-5 text-sm">Choose a keyword to see its details here.</p>;

  return (
    <>
      <BoardSplit label="The chosen keyword" panel={panel}>
        <div className="grid grid-cols-2 gap-3 @min-[680px]:grid-cols-4">
          <SummaryCard compact icon={<Library className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Keywords" value={data?.counts.all} hint={props.filtered ? 'with these filters' : 'in the library'} onClick={props.onClear} active={!props.filtered} tip="Show every keyword" />
          {websiteId ? (
            <SummaryCard compact icon={<Sparkles className="h-4 w-4 text-[#30c552]" aria-hidden />} label="Not used there" value={data?.counts.unused ?? undefined} hint={`on ${siteName}`} onClick={() => props.onUsage('unused')} active={usage === 'unused'} tip={`Keywords not used on ${siteName} yet: not an article there, not in its workflow, not waiting in a campaign, not a published post`} />
          ) : (
            <SummaryCard compact icon={<Sparkles className="h-4 w-4 text-[#30c552]" aria-hidden />} label="Suggest" value={undefined} display={<ArrowRight className="h-7 w-7 text-[var(--accent)]" aria-hidden />} hint="Random unused keywords for a website" onClick={props.onSuggest} tip="Pick random keywords that are not used on a website yet; they open in a new Bulk Campaign" />
          )}
          <SummaryCard compact icon={<LoaderCircle className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Being checked" value={data?.checking} hint="ChatGPT checks language and type" onClick={() => props.onStatus('checking')} active={status === 'checking'} tip="In batches of 100, between articles. Only confirmed keywords are suggested." />
          <SummaryCard compact icon={<CircleHelp className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="To set" value={data?.unsure} hint={data?.unsure ? 'ChatGPT could not tell' : 'Nothing to set'} onClick={() => props.onStatus('unsure')} active={status === 'unsure'} tip="Keywords ChatGPT could not tell: choose them and set the language and type" />
        </div>

        {selected.size ? (
          <div className="board-bulk flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-sm" role="region" aria-label="Selected keywords">
            <strong className="mr-1">{selected.size} selected</strong>
            <span className="text-muted text-xs">Set as:</span>
            {(
              [
                ['English', { language: 'en' }],
                ['German', { language: 'de' }],
                ['Celebrity', { kind: 'PERSON' }],
                ['Tigram', { kind: 'GENERAL' }],
              ] as const
            ).map(([label, change]) => (
              <Button key={label} size="sm" onClick={() => void props.onSetInfo(change, [...selected])}>
                {label}
              </Button>
            ))}
            <Button size="sm" variant="danger" onClick={() => props.onRemove([...selected])}>
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        ) : null}

        <div ref={box} className="board-table @container overflow-hidden rounded-xl" tabIndex={0} onKeyDown={onKeyDown} aria-label="Keywords: arrow keys choose, Enter shows the details">
          {error ? (
            <p className="px-4 py-3 text-sm text-[#ff3b30]" role="alert">
              Could not load the keywords: {error}
            </p>
          ) : !data ? (
            <div className="space-y-2 p-4" aria-busy="true">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-8 animate-pulse rounded bg-[var(--zebra)]" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              title={data.counts.all || props.filtered ? 'Nothing matches' : 'No keywords yet'}
              description={props.filtered ? 'Try another search or filter.' : 'Add your keyword sheet. Keywords of articles you write are added by themselves.'}
              action={
                props.filtered ? (
                  <Button size="sm" onClick={props.onClear}>
                    Clear the filters
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" onClick={props.onAdd}>
                    Add keywords
                  </Button>
                )
              }
            />
          ) : (
            <table className="board-list w-full table-fixed text-[13px]">
              <thead>
                <tr>
                  <th className="w-9 pl-3">
                    <input type="checkbox" aria-label="Select all on this page" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))} />
                  </th>
                  <th>Keyword</th>
                  <th className="hidden w-20 @min-[620px]:table-cell">Language</th>
                  <th className="w-24">Type</th>
                  <th className="hidden w-36 @min-[520px]:table-cell">Check</th>
                  <th className="hidden w-40 @min-[760px]:table-cell">Used on</th>
                  <th className="hidden w-24 pr-3 @min-[880px]:table-cell">Added</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const ck = checkState(r);
                  const on = wide && r.id === chosen;
                  return (
                    <tr key={r.id} {...rowProps(r)}>
                      <td className="pl-3">
                        <input type="checkbox" aria-label={`Select ${r.keyword}`} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                      </td>
                      <td className="min-w-0">
                        <div className="truncate font-medium" title={r.keyword}>
                          {r.keyword}
                        </div>
                        <div className="sub truncate text-xs" title={r.title ?? undefined}>
                          {r.title ?? (r.secondaryKeywords.length ? plural(r.secondaryKeywords.length, 'secondary keyword') : r.source === 'HISTORY' ? 'from your articles' : 'added by you')}
                        </div>
                      </td>
                      <td className="hidden @min-[620px]:table-cell" title={r.germanSite ? GERMAN_SITE_TIP : undefined}>
                        {r.language === 'de' ? 'German' : 'English'}
                      </td>
                      <td>{r.kind === 'GENERAL' ? 'Tigram' : 'Celebrity'}</td>
                      <td className="hidden @min-[520px]:table-cell" title={ck.tip}>
                        <span className="flex items-center gap-1.5">
                          <StatusDot tone={ck.tone} on={on} />
                          <span className="truncate">{ck.label}</span>
                        </span>
                      </td>
                      <td className="hidden @min-[760px]:table-cell">
                        {r.usedOn.length ? (
                          <span className="flex min-w-0 items-center gap-1" title={r.usedOn.map((u) => u.websiteName).join(', ')}>
                            {r.usedOn.slice(0, 4).map((u) => (
                              <SiteIcon key={u.websiteId} id={u.websiteId} name={u.websiteName} size="xs" />
                            ))}
                            <span className="sub truncate text-xs">{r.usedOn.length === 1 ? r.usedOn[0].websiteName : `${r.usedOn.length} websites`}</span>
                          </span>
                        ) : (
                          <span className="sub text-xs">not used yet</span>
                        )}
                      </td>
                      <td className="sub hidden pr-3 text-xs @min-[880px]:table-cell" title={formatDateTime(r.createdAt)}>
                        {new Date(r.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        {data && data.total > 0 ? <Pagination total={data.total} page={props.page} pageSize={props.pageSize} onPage={props.onPage} onPageSize={props.onPageSize} label="keywords" /> : null}
        <p className="text-muted text-[11px]">Click a keyword to see it on the right. Only confirmed keywords are suggested; keywords of the articles you write are added by themselves.</p>
      </BoardSplit>
      <Modal open={sheet && Boolean(current)} onClose={() => setSheet(false)} title={current?.keyword ?? ''} width={420}>
        {current ? <KeywordPanel r={current} websiteId={websiteId} onSetInfo={props.onSetInfo} onRemove={props.onRemove} bare /> : null}
      </Modal>
    </>
  );
}

function KeywordPanel({ r, websiteId, onSetInfo, onRemove, bare }: { r: LibraryEntry; websiteId: string; onSetInfo: (change: InfoChange, ids: string[]) => Promise<void>; onRemove: (ids: string[]) => void; bare?: boolean }) {
  const ck = checkState(r);
  const [busy, setBusy] = useState<string | null>(null);
  const set = async (label: string, change: InfoChange) => {
    setBusy(label);
    try {
      await onSetInfo(change, [r.id]);
    } finally {
      setBusy(null);
    }
  };
  const choice = (label: string, change: InfoChange, on: boolean, locked?: string) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      disabled={busy !== null || Boolean(locked)}
      title={locked}
      onClick={() => void set(label, change)}
      className={cx('rounded-md px-2.5 py-1 text-[12.5px] font-medium transition', on ? 'segment-on' : 'text-[var(--text)]/80 hover:text-[var(--text)]')}
    >
      {busy === label ? '…' : label}
    </button>
  );
  return (
    <div className="flex min-h-full flex-col">
      {bare ? null : (
        <PanelHead
          title={r.keyword}
          sub={r.title ?? undefined}
          status={
            <span className="flex items-center gap-1.5" title={ck.tip}>
              <StatusDot tone={ck.tone} />
              {ck.label}
            </span>
          }
        />
      )}
      <PanelFacts
        facts={[
          { label: 'Language', value: r.language === 'de' ? 'German' : 'English', tip: r.germanSite ? GERMAN_SITE_TIP : undefined },
          { label: 'Type', value: r.kind === 'GENERAL' ? 'Tigram' : 'Celebrity' },
          { label: 'From', value: r.source === 'HISTORY' ? 'Your articles' : 'Added by you' },
          { label: 'Added', value: formatDateTime(r.createdAt) },
        ]}
      />
      <div className="px-4 pt-4">
        <h3 className="text-muted mb-1.5 text-[11px] font-semibold tracking-wide uppercase">Set it as</h3>
        <div className="flex flex-wrap gap-2">
          <div className="segmented flex rounded-lg p-0.5" role="group" aria-label="Language">
            {choice('English', { language: 'en' }, r.sure && r.language === 'en', r.germanSite ? GERMAN_SITE_TIP : undefined)}
            {choice('German', { language: 'de' }, r.sure && r.language === 'de')}
          </div>
          <div className="segmented flex rounded-lg p-0.5" role="group" aria-label="Type">
            {choice('Celebrity', { kind: 'PERSON' }, r.sure && r.kind === 'PERSON')}
            {choice('Tigram', { kind: 'GENERAL' }, r.sure && r.kind === 'GENERAL')}
          </div>
        </div>
        {r.germanSite ? <p className="text-muted mt-1.5 text-[12px]">Used on a German website, so it stays German.</p> : null}
      </div>
      {r.relatedDetails ? (
        <div className="px-4 pt-4">
          <h3 className="text-muted mb-1 text-[11px] font-semibold tracking-wide uppercase">Related details</h3>
          <p className="text-[12.5px]">{r.relatedDetails}</p>
        </div>
      ) : null}
      <div className="px-4 pt-4">
        <h3 className="text-muted mb-1 text-[11px] font-semibold tracking-wide uppercase">Secondary keywords ({r.secondaryKeywords.length})</h3>
        {r.secondaryKeywords.length ? (
          <ul className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
            {r.secondaryKeywords.map((k) => (
              <li key={k} className="rounded-md bg-[var(--zebra)] px-1.5 py-0.5 text-[12px]">
                {k}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted text-[12.5px]">None</p>
        )}
      </div>
      {r.usedOn.length ? (
        <PanelList
          title="Used on"
          items={r.usedOn.map((u) => ({
            key: u.websiteId,
            label: (
              <span className="flex items-center gap-1.5">
                <SiteIcon id={u.websiteId} name={u.websiteName} size="xs" />
                {u.websiteName}
              </span>
            ),
            value: u.websiteId === websiteId ? 'the chosen website' : '',
          }))}
        />
      ) : (
        <p className="text-muted px-4 pt-4 text-[12.5px]">Not used on any website yet: it can be suggested everywhere in its language.</p>
      )}
      <div className="flex-1" />
      <PanelFoot>
        <Button size="sm" variant="danger" onClick={() => onRemove([r.id])}>
          <Trash2 className="h-3.5 w-3.5" /> Remove from library
        </Button>
      </PanelFoot>
    </div>
  );
}
