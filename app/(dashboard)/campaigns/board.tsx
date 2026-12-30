'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { CircleCheck, Download, FileCheck2, Layers, Pause, Play, SquareArrowOutUpRight, TriangleAlert, Zap } from 'lucide-react';
import { api } from '@/lib/client/api';
import type { Tone } from '@/lib/tasks/board-view';
import { Button, RelativeTime, useToast } from '@/components/client';
import { EmptyState, buttonClasses, cx, plural } from '@/components/ui';
import { SiteIcon } from '@/components/site-icon';
import { SummaryCard } from '@/components/summary-card';
import { startNavigation } from '@/components/nav-progress';
import { BoardSplit, PanelFacts, PanelFoot, PanelHead, PanelList, StatusDot, useRowChoice } from '@/components/board-layout';
import { writerLabel } from './shared';

export interface CampaignRow {
  id: string;
  name: string;
  status: string;
  message: string | null;
  createdAt: string;
  updatedAt?: string;
  websiteId: string;
  defaultWriter?: string;
  website: { name: string };
  _count: { rows: number };
  progress: { queued: number; running: number; review: number; drafts: number; failed: number; cancelled: number; waiting: number };
}

export type CampaignTab = 'all' | 'active' | 'needs' | 'done';
export const CAMPAIGN_TABS: { id: CampaignTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'needs', label: 'Needs You' },
  { id: 'done', label: 'Finished' },
];

const STATUS: Record<string, { label: string; tone: Tone }> = {
  QUEUEING: { label: 'Adding rows', tone: 'blue' },
  ACTIVE: { label: 'Active', tone: 'blue' },
  PAUSED: { label: 'Paused', tone: 'orange' },
  COMPLETED: { label: 'Finished', tone: 'green' },
  CANCELLED: { label: 'Cancelled', tone: 'gray' },
};
export const campaignStatus = (status: string) => STATUS[status] ?? { label: status.toLowerCase(), tone: 'gray' as Tone };

/** Articles of the campaign that wait for the owner: to review, failed, or held by a sign-in or a limit. */
export const needsYou = (c: CampaignRow) => c.progress.review + c.progress.failed + c.progress.waiting;
const articleCount = (c: CampaignRow) => Object.values(c.progress).reduce((a, b) => a + b, 0);
const finished = (c: CampaignRow) => c.progress.drafts + c.progress.review + c.progress.failed + c.progress.cancelled;

export function inTab(c: CampaignRow, tab: CampaignTab): boolean {
  if (tab === 'active') return c.status === 'QUEUEING' || c.status === 'ACTIVE' || c.status === 'PAUSED';
  if (tab === 'needs') return needsYou(c) > 0;
  if (tab === 'done') return c.status === 'COMPLETED' || c.status === 'CANCELLED';
  return true;
}

export function matches(c: CampaignRow, q: string): boolean {
  const s = q.trim().toLowerCase();
  return !s || c.name.toLowerCase().includes(s) || c.website.name.toLowerCase().includes(s);
}

/** The page's live line under its title. */
export function campaignsLine(rows: CampaignRow[]): string {
  const active = rows.filter((c) => inTab(c, 'active')).length;
  const need = rows.reduce((a, c) => a + needsYou(c), 0);
  const drafts = rows.reduce((a, c) => a + c.progress.drafts, 0);
  return `${plural(rows.length, 'campaign')} · ${active} active · ${plural(drafts, 'draft')}${need ? ` · ${need} need${need === 1 ? 's' : ''} you` : ''}`;
}

const BAR: Record<Tone, string> = { blue: 'bg-[#0a7aff]', orange: 'bg-[#ff9f0a]', green: 'bg-[#30c552]', red: 'bg-[#ff3b30]', gray: 'bg-[#a1a1a6]' };

/**
 * Bulk Campaigns in the New UI (owner request 2026-12-30, “har page ka ui set krde”): four cards, the campaigns as the
 * Article Queue's list, the chosen campaign's articles and buttons in a panel on the right.
 */
export function CampaignBoard({ rows, tab, q, onTab, onSearch, chosen, choose, reload }: { rows: CampaignRow[] | null; tab: CampaignTab; q: string; onTab: (t: CampaignTab) => void; onSearch: (q: string) => void; chosen: string | null; choose: (id: string) => void; reload: () => Promise<void> }) {
  const router = useRouter();
  const all = useMemo(() => rows ?? [], [rows]);
  const shown = useMemo(() => all.filter((c) => inTab(c, tab) && matches(c, q)), [all, tab, q]);
  const open = useCallback(
    (c: CampaignRow) => {
      startNavigation(`/campaigns/${c.id}`);
      router.push(`/campaigns/${c.id}`);
    },
    [router],
  );
  const { box, wide, onKeyDown, rowProps } = useRowChoice(shown, chosen, choose, open);
  const sum = (k: keyof CampaignRow['progress']) => all.reduce((a, c) => a + c.progress[k], 0);
  const rowsTotal = all.reduce((a, c) => a + c._count.rows, 0);
  const need = all.reduce((a, c) => a + needsYou(c), 0);
  const current = shown.find((c) => c.id === chosen) ?? null;

  if (rows === null) return <div className="board-table text-muted rounded-xl p-5 text-sm">Loading…</div>;
  if (!all.length)
    return (
      <div className="board-table rounded-xl">
        <EmptyState
          icon={<Layers className="h-8 w-8" />}
          title="No campaigns yet"
          description="Paste keywords (one per line, “keyword | secondary | title”, CSV or spreadsheet columns) to create your first campaign."
          action={
            <Link href="/campaigns/new" className={buttonClasses('primary')}>
              New campaign
            </Link>
          }
        />
      </div>
    );

  return (
    <BoardSplit label="The chosen campaign" panel={current ? <CampaignPanel c={current} onOpen={() => open(current)} reload={reload} /> : <p className="text-muted p-5 text-sm">Choose a campaign to see its articles here.</p>}>
      <div className="grid grid-cols-2 gap-3 @min-[680px]:grid-cols-4">
        <SummaryCard compact icon={<Zap className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Active" value={all.filter((c) => inTab(c, 'active')).length} hint={sum('running') || sum('queued') ? `${sum('running')} articles running · ${sum('queued')} queued` : 'No article waiting'} onClick={() => onTab('active')} active={tab === 'active'} tip="Campaigns still adding or writing articles (also when paused)" />
        <SummaryCard compact icon={<TriangleAlert className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="Needs you" value={need} hint={need ? [sum('review') ? `${sum('review')} review` : '', sum('failed') ? `${sum('failed')} failed` : '', sum('waiting') ? `${sum('waiting')} sign-in or limits` : ''].filter(Boolean).slice(0, 2).join(' · ') : 'Nothing waiting'} onClick={() => onTab('needs')} active={tab === 'needs'} tip="Articles of your campaigns to review, failed, or held by a sign-in or a limit" />
        <SummaryCard compact icon={<FileCheck2 className="h-4 w-4 text-[#30c552]" aria-hidden />} label="Drafts" value={sum('drafts')} hint={`of ${plural(rowsTotal, 'row')}`} href="/history?group=draft" tip="WordPress drafts made from your campaigns (Article History lists every draft)" />
        <SummaryCard compact icon={<CircleCheck className="h-4 w-4 text-[#a1a1a6]" aria-hidden />} label="Finished" value={all.filter((c) => inTab(c, 'done')).length} hint={`${all.filter((c) => c.status === 'CANCELLED').length} cancelled`} onClick={() => onTab('done')} active={tab === 'done'} tip="Campaigns with every article done, or cancelled" />
      </div>

      <div ref={box} className="board-table @container overflow-hidden rounded-xl" tabIndex={0} onKeyDown={onKeyDown} aria-label="Campaigns: arrow keys choose, Enter opens">
        {shown.length === 0 ? (
          <EmptyState
            title={q.trim() ? 'No campaign matches the search' : `No campaign in “${CAMPAIGN_TABS.find((t) => t.id === tab)?.label}”`}
            description={`${plural(all.length, 'campaign')} in all.`}
            action={
              <Button
                size="sm"
                onClick={() => {
                  onTab('all');
                  onSearch('');
                }}
              >
                Show all campaigns
              </Button>
            }
          />
        ) : (
          <table className="board-list w-full table-fixed text-[13px]">
            <thead>
              <tr>
                <th className="pl-4">Campaign</th>
                <th className="w-11 @min-[640px]:w-36">
                  <span className="sr-only @min-[640px]:not-sr-only">Website</span>
                </th>
                <th className="hidden w-14 text-right @min-[520px]:table-cell">Rows</th>
                <th className="hidden w-36 @min-[560px]:table-cell">Progress</th>
                <th className="w-28">Status</th>
                <th className="hidden w-20 pr-4 @min-[700px]:table-cell">Created</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const st = campaignStatus(c.status);
                const total = articleCount(c);
                const done = finished(c);
                const on = wide && c.id === chosen;
                const n = needsYou(c);
                return (
                  <tr key={c.id} {...rowProps(c)}>
                    <td className="min-w-0 pl-4">
                      <div className="truncate font-medium" title={c.name}>
                        {c.name}
                      </div>
                      <div className="sub truncate text-xs" title={c.message ?? undefined}>
                        {n ? `${n} need${n === 1 ? 's' : ''} you · ` : ''}
                        {c.message ?? `${plural(c.progress.drafts, 'draft')} so far`}
                      </div>
                    </td>
                    <td>
                      <span className="flex min-w-0 items-center gap-2" title={c.website.name}>
                        <SiteIcon id={c.websiteId} name={c.website.name} size="xs" />
                        <span className="hidden truncate @min-[640px]:inline">{c.website.name}</span>
                      </span>
                    </td>
                    <td className="hidden text-right tabular-nums @min-[520px]:table-cell">{c._count.rows}</td>
                    <td className="hidden @min-[560px]:table-cell">
                      <div className="sub flex justify-between text-xs tabular-nums">
                        <span>{total ? `${done} / ${total}` : 'not started'}</span>
                        {total ? <span>{Math.round((done / total) * 100)}%</span> : null}
                      </div>
                      <div className="bar-track mt-1 h-1 overflow-hidden rounded-full" role="progressbar" aria-label={`Articles finished in ${c.name}`} aria-valuenow={total ? Math.round((done / total) * 100) : 0} aria-valuemin={0} aria-valuemax={100}>
                        <div className={cx('bar-fill h-full rounded-full', BAR[c.progress.failed ? 'red' : n ? 'orange' : st.tone === 'gray' ? 'gray' : 'green'])} style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
                      </div>
                    </td>
                    <td>
                      <span className="flex items-center gap-1.5">
                        <StatusDot tone={st.tone} on={on} />
                        <span className="truncate">{st.label}</span>
                      </span>
                    </td>
                    <td className="sub hidden pr-4 text-xs @min-[700px]:table-cell">
                      <RelativeTime value={c.createdAt} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <p className="text-muted text-[11px]">Refreshed every 10 s. Click a campaign to see it on the right, double-click (or Enter) to open it.</p>
    </BoardSplit>
  );
}

function CampaignPanel({ c, onOpen, reload }: { c: CampaignRow; onOpen: () => void; reload: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const st = campaignStatus(c.status);
  const p = c.progress;
  const total = articleCount(c);
  async function act(path: 'pause' | 'resume', done: string) {
    setBusy(true);
    try {
      await api(`/api/campaigns/${c.id}/${path}`, { method: 'POST' });
      toast('success', done);
      await reload();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex min-h-full flex-col">
      <PanelHead
        title={c.name}
        sub={
          <span className="flex items-center gap-1.5">
            <SiteIcon id={c.websiteId} name={c.website.name} size="xs" />
            {c.website.name}
          </span>
        }
        status={
          <span className="flex items-center gap-1.5">
            <StatusDot tone={st.tone} />
            {st.label}
          </span>
        }
      />
      {c.message ? <p className="text-muted px-4 pt-2 text-[12.5px]">{c.message}</p> : null}
      <PanelFacts
        facts={[
          { label: 'Rows', value: c._count.rows },
          { label: 'Articles', value: total, tip: 'Articles made from the rows so far' },
          { label: 'Writer', value: !c.defaultWriter || c.defaultWriter === 'AUTO' ? 'Automatic' : writerLabel(c.defaultWriter), tip: 'Automatic: the Smart Router picks a writer per row' },
          { label: 'Created', value: <RelativeTime value={c.createdAt} /> },
        ]}
      />
      <PanelList
        title="Articles"
        items={[
          { key: 'drafts', label: 'Drafts in WordPress', value: p.drafts, tone: 'green' },
          { key: 'running', label: 'Being written', value: p.running, tone: 'blue' },
          { key: 'queued', label: 'Queued', value: p.queued, tone: 'gray' },
          { key: 'waiting', label: 'Waiting: sign-in or limits', value: p.waiting, tone: 'orange' },
          { key: 'review', label: 'To review or approve', value: p.review, tone: 'orange' },
          { key: 'failed', label: 'Failed', value: p.failed, tone: 'red' },
          { key: 'cancelled', label: 'Cancelled', value: p.cancelled, tone: 'gray' },
        ]}
      />
      {c.status === 'PAUSED' ? <p className="text-muted px-4 pt-3 text-[12px]">Paused: no new article of this campaign starts until you resume.</p> : null}
      <div className="flex-1" />
      <PanelFoot>
        <Button size="sm" variant="primary" onClick={onOpen}>
          <SquareArrowOutUpRight className="h-3.5 w-3.5" /> Open campaign
        </Button>
        {c.status === 'PAUSED' ? (
          <Button size="sm" onClick={() => void act('resume', 'Campaign resumed.')} loading={busy}>
            <Play className="h-3.5 w-3.5" /> Resume
          </Button>
        ) : c.status === 'ACTIVE' || c.status === 'QUEUEING' ? (
          <Button size="sm" onClick={() => void act('pause', 'Paused: no new article of this campaign starts.')} loading={busy}>
            <Pause className="h-3.5 w-3.5" /> Pause
          </Button>
        ) : null}
        <a className={buttonClasses('secondary', 'sm')} href={`/api/campaigns/${c.id}/export`} title="Every row with its article, status and WordPress link">
          <Download className="h-3.5 w-3.5" /> Export CSV
        </a>
      </PanelFoot>
    </div>
  );
}
