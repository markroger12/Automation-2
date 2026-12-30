'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, CircleDashed, FileText, PenLine, Sparkles, SquareArrowOutUpRight, User } from 'lucide-react';
import type { Tone } from '@/lib/tasks/board-view';
import { Modal, RelativeTime, usePersistentState } from '@/components/client';
import { EmptyState, PageHeader, buttonClasses, cx, plural } from '@/components/ui';
import { SummaryCard } from '@/components/summary-card';
import { startNavigation } from '@/components/nav-progress';
import { BoardSplit, BoardTabs, PanelFacts, PanelFoot, PanelHead, PanelList, StatusDot, useRowChoice } from '@/components/board-layout';
import { NewWriterButton, type StartOption } from './new-writer';

export interface WriterRow {
  /** The writer's key. */
  id: string;
  name: string;
  description: string;
  /** About a person, or any topic. */
  person: boolean;
  /** Built-in writers are always active. */
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  own: boolean;
  articles: number;
  test: { ok: boolean; words: number; faqs: number; at: string } | null;
  highlights: string[];
  stages: { key: string; kind: string; description: string }[];
  /** A new writer can start from it. */
  canStart: boolean;
  updatedAt: string | null;
}

export type WriterTab = 'all' | 'own' | 'builtin';
export const WRITER_TABS: { id: WriterTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'own', label: 'Your writers' },
  { id: 'builtin', label: 'Built-in' },
];

const STATUS: Record<WriterRow['status'], { label: string; tone: Tone; help: string }> = {
  ACTIVE: { label: 'Active', tone: 'green', help: 'Offered everywhere a writer is chosen.' },
  DRAFT: { label: 'Draft', tone: 'orange', help: 'Only on its page until you make it active.' },
  ARCHIVED: { label: 'Archived', tone: 'gray', help: 'Hidden from the writer lists; its articles still finish.' },
};
export const writerStatus = (s: WriterRow['status']) => STATUS[s] ?? STATUS.DRAFT;

export function inWriterTab(w: WriterRow, tab: WriterTab): boolean {
  if (tab === 'own') return w.own;
  if (tab === 'builtin') return !w.own;
  return true;
}

/** The page's live line under its title. */
export function writersLine(writers: WriterRow[]): string {
  const own = writers.filter((w) => w.own);
  const active = own.filter((w) => w.status === 'ACTIVE').length;
  const drafts = own.filter((w) => w.status === 'DRAFT').length;
  return [plural(writers.length - own.length, 'built-in writer'), own.length ? `${own.length} of your own (${active} active${drafts ? `, ${drafts} draft${drafts === 1 ? '' : 's'}` : ''})` : 'none of your own yet'].join(' · ');
}

/**
 * The Writers page (both looks). Legacy shows `children` (its cards, drawn on the server) as before; the New UI shows
 * tabs and a search in the bar, cards, every writer in one list and the chosen writer in a panel on the right
 * (owner request 2026-12-30, “har page ka ui set krde”).
 */
export function WritersView({ writers, own, description, actions, tools, children }: { writers: WriterRow[]; own: StartOption[]; description: string; actions: ReactNode; tools: ReactNode; children: ReactNode }) {
  const [tab, setTab] = usePersistentState<WriterTab>('writers-board:tab', 'all');
  return (
    <>
      <PageHeader
        title="Writers"
        description={description}
        line={writersLine(writers)}
        actions={
          <>
            <span className="new-only">
              <BoardTabs tabs={WRITER_TABS.map((t) => ({ ...t, count: writers.filter((w) => inWriterTab(w, t.id)).length }))} active={tab} onChange={setTab} noun="writer" />
              {tools}
            </span>
            {actions}
          </>
        }
      />
      <div className="legacy-only">{children}</div>
      <div className="new-only">
        <WriterBoard writers={writers} own={own} tab={tab} setTab={setTab} />
      </div>
    </>
  );
}

function WriterBoard({ writers, own, tab, setTab }: { writers: WriterRow[]; own: StartOption[]; tab: WriterTab; setTab: (t: WriterTab) => void }) {
  const router = useRouter();
  const [chosen, setChosen] = usePersistentState<string | null>('writers-board:chosen', null);
  const [sheet, setSheet] = useState(false);
  const shown = useMemo(() => writers.filter((w) => inWriterTab(w, tab)), [writers, tab]);
  const choose = useCallback((id: string) => setChosen(id), [setChosen]);
  // Your writers open their page; a built-in writer has no page of its own: its details are the panel.
  const open = useCallback(
    (w: WriterRow) => {
      setChosen(w.id);
      if (w.own && window.matchMedia('(min-width: 1280px)').matches) {
        startNavigation(`/writers/${w.id}`);
        router.push(`/writers/${w.id}`);
      } else if (!window.matchMedia('(min-width: 1280px)').matches) setSheet(true);
    },
    [router, setChosen],
  );
  const { box, wide, onKeyDown, rowProps } = useRowChoice(shown, chosen, choose, open);
  const current = shown.find((w) => w.id === chosen) ?? null;
  const mine = writers.filter((w) => w.own);
  const articles = writers.reduce((n, w) => n + w.articles, 0);
  const untested = mine.filter((w) => w.status !== 'ARCHIVED' && !w.test?.ok).length;

  return (
    <>
      <BoardSplit label="The chosen writer" panel={current ? <WriterPanel w={current} own={own} /> : <p className="text-muted p-5 text-sm">Choose a writer to see it here.</p>}>
        <div className="grid grid-cols-2 gap-3 @min-[680px]:grid-cols-4">
          <SummaryCard compact icon={<Sparkles className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Built-in" value={writers.length - mine.length} hint="Always active" onClick={() => setTab('builtin')} active={tab === 'builtin'} />
          <SummaryCard compact icon={<PenLine className="h-4 w-4 text-[#bf5af2]" aria-hidden />} label="Your writers" value={mine.length} hint={mine.length ? `${mine.filter((w) => w.status === 'ACTIVE').length} active` : 'Build one with your prompt'} onClick={() => setTab('own')} active={tab === 'own'} />
          <SummaryCard compact icon={<CircleAlert className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="Not tested" value={untested} hint={untested ? 'Test before making active' : 'All tested'} onClick={() => setTab('own')} tip="Your writers whose last test is missing or found problems" />
          <SummaryCard compact icon={<FileText className="h-4 w-4 text-[#30c552]" aria-hidden />} label="Articles" value={articles} hint="Written by these writers" href="/history" />
        </div>
        <div ref={box} className="board-table @container overflow-hidden rounded-xl" tabIndex={0} onKeyDown={onKeyDown} aria-label="Writers: arrow keys choose, Enter opens">
          {shown.length === 0 ? (
            <EmptyState icon={<Sparkles className="h-5 w-5" />} title="No writer of your own yet" description="Start from Celebrity 2 to keep its steps with your own prompt, or from an empty writer. It stays a draft until you test it and make it active. Writers exported on another PC come in with Import." action={<NewWriterButton own={own} />} />
          ) : (
            <table className="board-list w-full table-fixed text-[13px]">
              <thead>
                <tr>
                  <th className="pl-4">Writer</th>
                  <th className="hidden w-28 @min-[560px]:table-cell">About</th>
                  <th className="w-28">Status</th>
                  <th className="hidden w-44 @min-[720px]:table-cell">Test</th>
                  <th className="hidden w-20 pr-4 text-right @min-[480px]:table-cell">Articles</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((w) => {
                  const st = writerStatus(w.status);
                  return (
                    <tr key={w.id} {...rowProps(w)}>
                      <td className="min-w-0 pl-4">
                        <span className="flex min-w-0 items-center gap-2.5">
                          <WriterIcon person={w.person} />
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{w.name}</span>
                            <span className="sub block truncate text-xs">{w.own ? w.description || 'Your writer' : 'Built-in'}</span>
                          </span>
                        </span>
                      </td>
                      <td className="hidden @min-[560px]:table-cell">{w.person ? 'A person' : 'Any topic'}</td>
                      <td>
                        <span className="flex items-center gap-1.5" title={w.own ? st.help : 'Built-in writers are always offered'}>
                          <StatusDot tone={st.tone} on={wide && w.id === chosen} />
                          {st.label}
                        </span>
                      </td>
                      <td className="hidden @min-[720px]:table-cell">{w.own ? <TestLine w={w} /> : <span className="sub">–</span>}</td>
                      <td className="hidden pr-4 text-right tabular-nums @min-[480px]:table-cell">{w.articles}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <p className="text-muted text-[11px]">Click a writer to see it on the right. Double-click (or Enter) opens your writer&apos;s page, where you change its prompt and test it.</p>
      </BoardSplit>
      <Modal open={sheet && Boolean(current) && !wide} onClose={() => setSheet(false)} title={current?.name ?? ''} width={440}>
        {current ? <WriterPanel w={current} own={own} bare /> : null}
      </Modal>
    </>
  );
}

function WriterIcon({ person }: { person: boolean }) {
  return (
    <span className={cx('grid h-7 w-7 shrink-0 place-items-center rounded-lg', person ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300')} aria-hidden>
      {person ? <User className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
    </span>
  );
}

function TestLine({ w }: { w: WriterRow }) {
  const t = w.test;
  return (
    <span className="flex items-center gap-1.5 truncate">
      {t ? t.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" aria-hidden /> : <CircleAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden /> : <CircleDashed className="text-muted h-3.5 w-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{t ? (t.ok ? `${t.words} words · ${t.faqs} FAQs` : 'Problems found') : 'Not tested'}</span>
    </span>
  );
}

const STAGE_TONE: Record<string, Tone> = { chatgpt: 'blue', gate: 'orange', wordpress: 'green' };

function WriterPanel({ w, own, bare }: { w: WriterRow; own: StartOption[]; bare?: boolean }) {
  const st = writerStatus(w.status);
  return (
    <div className="flex min-h-full flex-col">
      {bare ? null : (
        <div className="flex items-center gap-3 px-4 pt-4">
          <WriterIcon person={w.person} />
          <div className="min-w-0">
            <PanelHead title={w.name} />
          </div>
        </div>
      )}
      <div className={cx('text-[12.5px]', bare ? '' : 'px-4 pt-1')}>
        <div className="flex items-center gap-1.5">
          <StatusDot tone={st.tone} /> {w.own ? st.label : 'Built-in · always active'}
        </div>
        {w.description ? <p className="text-muted mt-1.5 leading-relaxed">{w.description}</p> : null}
      </div>
      <PanelFacts
        facts={[
          { label: 'About', value: w.person ? 'A person' : 'Any topic' },
          { label: 'Articles', value: w.articles },
          ...(w.own
            ? [
                { label: 'Last test', value: w.test ? <RelativeTime value={w.test.at} /> : 'Not tested', tip: w.test ? (w.test.ok ? `${w.test.words} words · ${w.test.faqs} FAQs` : 'The last test found problems') : undefined },
                { label: 'Changed', value: <RelativeTime value={w.updatedAt} /> },
              ]
            : [{ label: 'Steps', value: w.stages.length }]),
        ]}
      />
      {w.highlights.length ? (
        <div className="px-4 pt-4">
          <h3 className="text-muted mb-1.5 text-[11px] font-semibold tracking-wide uppercase">What it does</h3>
          <ul className="list-disc space-y-1 pl-4 text-[12.5px] leading-relaxed">
            {w.highlights.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {w.stages.length ? (
        <PanelList
          title={`Steps (${w.stages.length})`}
          items={w.stages.map((s, i) => ({ key: s.key, label: <span title={s.description}>{`${i + 1}. ${s.key}`}</span>, value: s.kind, tone: STAGE_TONE[s.kind] ?? 'gray' }))}
        />
      ) : null}
      <div className="flex-1" />
      <PanelFoot>
        {w.own ? (
          <Link className={buttonClasses('primary', 'sm')} href={`/writers/${w.id}`}>
            <SquareArrowOutUpRight className="h-3.5 w-3.5" /> Open writer
          </Link>
        ) : null}
        {w.canStart ? <NewWriterButton own={own} initial={w.id} label={w.own ? 'Make a copy' : 'Use as a start'} variant={w.own ? 'secondary' : 'primary'} size="sm" /> : null}
        {!w.own ? (
          <Link className={buttonClasses('secondary', 'sm')} href="/prompts">
            Edit prompts
          </Link>
        ) : null}
      </PanelFoot>
    </div>
  );
}
