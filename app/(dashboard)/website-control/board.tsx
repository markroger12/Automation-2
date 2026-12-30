'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { ExternalLink, HeartPulse, ListTodo, Pause, Play, Save, SquareArrowOutUpRight, TriangleAlert, Globe } from 'lucide-react';
import { api } from '@/lib/client/api';
import type { Tone } from '@/lib/tasks/board-view';
import type { websiteGrid } from '@/lib/website-control';
import { Button, Modal, RelativeTime, useToast } from '@/components/client';
import { Input } from '@/components/form';
import { EmptyState, buttonClasses, cx, plural } from '@/components/ui';
import { SiteIcon } from '@/components/site-icon';
import { SummaryCard } from '@/components/summary-card';
import { startNavigation } from '@/components/nav-progress';
import { BoardSplit, PanelFacts, PanelFoot, PanelHead, PanelList, StatusDot, useRowChoice } from '@/components/board-layout';

export type Row = Awaited<ReturnType<typeof websiteGrid>>[number];

export type ControlTab = 'all' | 'attention' | 'paused';
export const CONTROL_TABS: { id: ControlTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'paused', label: 'Paused' },
];

export const HEALTH_STATE: Record<string, { label: string; tone: Tone }> = {
  OK: { label: 'Healthy', tone: 'green' },
  WARN: { label: 'Needs attention', tone: 'orange' },
  FAIL: { label: 'Failing', tone: 'red' },
  UNKNOWN: { label: 'No data', tone: 'gray' },
};
export const healthState = (overall: string) => HEALTH_STATE[overall] ?? HEALTH_STATE.UNKNOWN;
const SESSION_WORD: Record<string, { label: string; tone: Tone }> = { ACTIVE: { label: 'Signed in', tone: 'green' }, LOGIN_REQUIRED: { label: 'Login needed', tone: 'red' }, EXPIRED: { label: 'Expired', tone: 'red' } };
export const sessionWord = (s: string) => SESSION_WORD[s] ?? { label: s === 'NO PROFILE' ? 'No profile yet' : 'Not checked', tone: 'gray' as Tone };

export function inControlTab(w: Row, tab: ControlTab): boolean {
  if (tab === 'attention') return w.health.overall === 'WARN' || w.health.overall === 'FAIL';
  if (tab === 'paused') return w.paused || !w.active;
  return true;
}

/** The page's live line under its title. */
export function controlLine(websites: Row[]): string {
  const paused = websites.filter((w) => w.paused).length;
  const attention = websites.filter((w) => inControlTab(w, 'attention')).length;
  const publish = websites.filter((w) => w.canPublish).length;
  return [plural(websites.length, 'website'), paused ? `${paused} paused` : '', attention ? `${attention} need${attention === 1 ? 's' : ''} attention` : 'all healthy', publish ? `${publish} may publish` : 'drafts only'].filter(Boolean).join(' · ');
}

/** Pause or resume a website, its priority and how many of its articles run at once (both looks). */
export function Controls({ row, inPanel }: { row: Row; inPanel?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [priority, setPriority] = useState(String(row.priority));
  const [quota, setQuota] = useState(String(row.queueQuota));
  const [busy, setBusy] = useState<string | null>(null);
  async function save(kind: string, body: Record<string, unknown>, ok: string) {
    setBusy(kind);
    try {
      await api(`/api/website-control/${row.id}`, { method: 'PATCH', body });
      toast('success', ok);
      router.refresh();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  const dirty = priority !== String(row.priority) || quota !== String(row.queueQuota);
  return (
    <div className={cx('border-app flex flex-wrap items-center gap-x-4 gap-y-2 border-t', inPanel ? 'mx-4 mt-4 px-0 pt-3' : 'px-5 py-3')}>
      <Button size="sm" variant={row.paused ? 'primary' : 'secondary'} loading={busy === 'pause'} onClick={() => void save('pause', { paused: !row.paused }, row.paused ? `${row.name} resumed.` : `${row.name} paused: no new articles start.`)}>
        {row.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />} {row.paused ? 'Resume' : 'Pause'}
      </Button>
      <label className="flex items-center gap-2 text-xs" title="Higher goes first when several websites have articles waiting (−10 to 10).">
        <span className="text-muted">Priority</span>
        <Input className="h-8 w-20!" type="number" min={-10} max={10} aria-label={`Priority of ${row.name}`} value={priority} onChange={(e) => setPriority(e.target.value)} />
      </label>
      <label className="flex items-center gap-2 whitespace-nowrap text-xs" title="How many of its articles may be in progress at once (0 = no limit).">
        <span className="text-muted">Max in progress</span>
        <Input className="h-8 w-20!" type="number" min={0} max={20} aria-label={`Articles in progress at once for ${row.name} (0 = no limit)`} value={quota} onChange={(e) => setQuota(e.target.value)} />
      </label>
      <Button size="sm" variant={dirty ? 'primary' : 'ghost'} disabled={!dirty} loading={busy === 'limits'} onClick={() => void save('limits', { priority: Number(priority), queueQuota: Number(quota) }, 'Saved.')}>
        <Save className="h-3.5 w-3.5" /> Save
      </Button>
      <Link className="text-muted ml-auto text-xs font-medium hover:text-[var(--text)] hover:underline" href={`/websites/${row.id}?tab=settings`}>
        All settings →
      </Link>
    </div>
  );
}


/**
 * Website Control in the New UI (owner request 2026-12-30, “har page ka ui set krde”): cards, the websites as a list with
 * their health, session and limits, and the chosen website's facts, articles and controls in a panel on the right.
 */
export function ControlBoard({ websites, tab, setTab }: { websites: Row[]; tab: ControlTab; setTab: (t: ControlTab) => void }) {
  const router = useRouter();
  const [chosen, setChosen] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const shown = useMemo(() => websites.filter((w) => inControlTab(w, tab)), [websites, tab]);
  const goTo = useCallback(
    (w: Row) => {
      startNavigation(`/websites/${w.id}`);
      router.push(`/websites/${w.id}`);
    },
    [router],
  );
  const choose = useCallback((id: string) => setChosen(id), []);
  // A wide window shows the website in the panel (double-click opens its page); a narrow one shows it in a window.
  const { box, wide, onKeyDown, rowProps } = useRowChoice(shown, chosen, choose, (w: Row) => {
    setChosen(w.id);
    if (window.matchMedia('(min-width: 1280px)').matches) goTo(w);
    else setSheet(true);
  });
  const current = shown.find((w) => w.id === chosen) ?? null;
  const attention = websites.filter((w) => inControlTab(w, 'attention')).length;
  const inProgress = websites.reduce((n, w) => n + w.counts.queued + w.counts.running, 0);
  const review = websites.reduce((n, w) => n + w.counts.review, 0);
  return (
    <>
      <BoardSplit label="The chosen website" panel={current ? <ControlPanel w={current} onOpen={() => goTo(current)} /> : <p className="text-muted p-5 text-sm">Choose a website to see it here.</p>}>
        <div className="grid grid-cols-2 gap-3 @min-[680px]:grid-cols-4">
          <SummaryCard compact icon={<Globe className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Websites" value={websites.length} hint={`${websites.filter((w) => w.paused).length} paused`} onClick={() => setTab('all')} active={tab === 'all'} />
          <SummaryCard compact icon={<HeartPulse className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="Need attention" value={attention} hint={attention ? 'Health warnings or failures' : 'All healthy'} onClick={() => setTab('attention')} active={tab === 'attention'} tip="Measured health: session tests, REST and permission checks, draft saves and media uploads" />
          <SummaryCard compact icon={<ListTodo className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Queued or running" value={inProgress} hint="Open the Article Queue" href="/queue" />
          <SummaryCard compact icon={<TriangleAlert className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="To review" value={review} hint={review ? 'Open them' : 'Nothing waits for you'} href="/queue?group=review" />
        </div>
        <div ref={box} className="board-table @container overflow-hidden rounded-xl" tabIndex={0} onKeyDown={onKeyDown} aria-label="Websites: arrow keys choose, Enter opens">
          {shown.length === 0 ? (
            <EmptyState
              title={`No website in “${CONTROL_TABS.find((t) => t.id === tab)?.label}”`}
              description={`${plural(websites.length, 'website')} in all.`}
              action={
                <button type="button" className={buttonClasses('secondary', 'sm')} onClick={() => setTab('all')}>
                  Show all websites
                </button>
              }
            />
          ) : (
            <table className="board-list w-full table-fixed text-[13px]">
              <thead>
                <tr>
                  <th className="pl-4">Website</th>
                  <th className="w-36">Health</th>
                  <th className="hidden w-32 @min-[560px]:table-cell">Session</th>
                  <th className="hidden w-20 text-right @min-[700px]:table-cell" title="Higher goes first when several websites have articles waiting">Priority</th>
                  <th className="hidden w-24 text-right @min-[760px]:table-cell" title="How many of its articles may be in progress at once (0 = no limit)">At once</th>
                  <th className="hidden w-24 text-right @min-[640px]:table-cell" title="Queued or being written">In progress</th>
                  <th className="hidden w-28 pr-4 @min-[820px]:table-cell">Publishing</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((w) => {
                  const h = healthState(w.health.overall);
                  const se = sessionWord(w.session);
                  return (
                    <tr key={w.id} {...rowProps(w)}>
                      <td className="min-w-0 pl-4">
                        <span className="flex min-w-0 items-center gap-2.5">
                          <SiteIcon id={w.id} name={w.name} size="sm" />
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{w.name}</span>
                            <span className="sub block truncate text-xs">
                              {w.publicUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                              {w.paused ? ' · paused' : !w.active ? ' · inactive' : ''}
                            </span>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="flex items-center gap-1.5" title={w.health.reason ?? undefined}>
                          <StatusDot tone={h.tone} on={wide && w.id === chosen} />
                          <span className="truncate">{h.label}</span>
                        </span>
                      </td>
                      <td className="hidden @min-[560px]:table-cell">
                        <span className="flex items-center gap-1.5">
                          <StatusDot tone={se.tone} on={wide && w.id === chosen} />
                          <span className="truncate">{se.label}</span>
                        </span>
                      </td>
                      <td className="hidden text-right tabular-nums @min-[700px]:table-cell">{w.priority}</td>
                      <td className="hidden text-right tabular-nums @min-[760px]:table-cell">{w.queueQuota || <span className="sub">no limit</span>}</td>
                      <td className="hidden text-right tabular-nums @min-[640px]:table-cell">{w.counts.queued + w.counts.running || <span className="sub">–</span>}</td>
                      <td className="hidden pr-4 @min-[820px]:table-cell">{w.canPublish ? <span className="font-medium text-[#ff3b30]">May publish</span> : <span className="sub">Drafts only</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <p className="text-muted text-[11px]">Click a website to see it and change its limits on the right, double-click (or Enter) to open its page.</p>
      </BoardSplit>
      <Modal open={sheet && Boolean(current) && !wide} onClose={() => setSheet(false)} title={current?.name ?? ''} width={440}>
        {current ? <ControlPanel w={current} onOpen={() => goTo(current)} bare /> : null}
      </Modal>
    </>
  );
}

function ControlPanel({ w, onOpen, bare }: { w: Row; onOpen: () => void; bare?: boolean }) {
  const h = healthState(w.health.overall);
  const se = sessionWord(w.session);
  const host = w.publicUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return (
    <div className="flex min-h-full flex-col">
      {bare ? null : (
        <div className="flex items-center gap-3 px-4 pt-4">
          <SiteIcon id={w.id} name={w.name} size="md" />
          <div className="min-w-0">
            <PanelHead title={w.name} />
          </div>
        </div>
      )}
      <div className={cx('text-[12.5px]', bare ? '' : 'px-4 pt-1')}>
        <a href={w.publicUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline">
          {host} <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
        <span className="text-muted">
          {' '}
          · {w.language === 'de' ? 'German' : 'English'} · {w.timezone}
        </span>
        <div className="mt-1.5 flex items-center gap-1.5">
          <StatusDot tone={h.tone} /> {h.label}
          {w.paused ? <span className="text-[#c27c00]"> · paused</span> : null}
          {!w.active ? <span className="text-muted"> · inactive</span> : null}
        </div>
      </div>
      {w.health.reason && w.health.overall !== 'OK' ? (
        <p className={cx('mt-3 flex items-start gap-2 rounded-md px-3 py-2 text-xs', bare ? '' : 'mx-4', w.health.overall === 'FAIL' ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'bg-amber-500/10 text-amber-800 dark:text-amber-300')}>
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {w.health.reason}
        </p>
      ) : null}
      <PanelFacts
        facts={[
          { label: 'Session', value: <span className="flex items-center gap-1.5"><StatusDot tone={se.tone} />{se.label}</span>, tip: w.sessionCheckedAt ? `Checked ${new Date(w.sessionCheckedAt).toLocaleString()}` : undefined },
          { label: 'Checked', value: <RelativeTime value={w.sessionCheckedAt} /> },
          { label: 'Categories', value: `${w.categories}${w.defaultCategory ? ` · default “${w.defaultCategory}”` : ' · no default'}`, tip: w.defaultCategory ? `Default category “${w.defaultCategory}”` : 'No default category' },
          { label: 'Editor', value: w.editor },
          { label: 'Internal links', value: plural(w.linkIndex, 'post'), tip: `“${w.internalLinkLine}” · ${plural(w.linkIndex, 'indexed post')}` },
          { label: 'Image template', value: `${w.imageTemplate.name}${w.imageTemplate.bodyTemplate ? ' + body' : ''}${w.imageTemplate.logo ? '' : ' · no logo'}` },
          { label: 'Workflow', value: w.workflow ? `${w.workflow.active ? 'On' : 'Off'} · ${plural(w.workflow.slots, 'slot')} a day` : 'None' },
          { label: 'Search Console', value: w.searchConsoleProperty ?? 'Not set', tip: w.searchConsoleProperty ?? undefined },
          { label: 'Rank Math', value: `${w.rankMath.mode}${w.rankMath.target ? ` · target ${w.rankMath.target}` : ''}` },
          { label: 'Prompts · rules', value: `${w.promptOverrides} · ${w.routingRules}`, tip: `${plural(w.promptOverrides, 'prompt override')} · ${plural(w.routingRules, 'writer rule')}` },
        ]}
      />
      <PanelList
        title="Articles"
        items={[
          { key: 'queued', label: 'Queued', value: w.counts.queued, tone: 'gray' },
          { key: 'running', label: 'Being written', value: w.counts.running, tone: 'blue' },
          { key: 'review', label: w.counts.review ? <Link className="hover:underline" href={`/queue?website=${w.id}&group=review`}>To review</Link> : 'To review', value: w.counts.review, tone: 'orange' },
          { key: 'paused', label: 'Paused', value: w.counts.paused, tone: 'orange' },
          { key: 'failed', label: w.counts.failed ? <Link className="hover:underline" href={`/queue?website=${w.id}&group=failed`}>Failed</Link> : 'Failed', value: w.counts.failed, tone: 'red' },
          { key: 'verified', label: 'Verified (7 days)', value: w.verified7d, tone: 'green' },
        ]}
      />
      <Controls key={w.id} row={w} inPanel={!bare} />
      <div className="flex-1" />
      <PanelFoot>
        <button type="button" className={buttonClasses('primary', 'sm')} onClick={onOpen}>
          <SquareArrowOutUpRight className="h-3.5 w-3.5" /> Open website
        </button>
        <Link className={buttonClasses('secondary', 'sm')} href={`/queue?website=${w.id}`}>
          Its articles
        </Link>
      </PanelFoot>
    </div>
  );
}
