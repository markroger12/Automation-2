'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Layers, Plus } from 'lucide-react';
import { api } from '@/lib/client/api';
import { RelativeTime, usePersistentState } from '@/components/client';
import { Card, Chip, EmptyState, PageHeader, ProgressBar, buttonClasses } from '@/components/ui';
import { SiteName } from '@/components/site-icon';
import { BoardSearch, BoardTabs } from '@/components/board-layout';
import { CampaignStatusChip } from './shared';
import { CAMPAIGN_TABS, CampaignBoard, campaignsLine, inTab, type CampaignRow, type CampaignTab } from './board';

type Row = CampaignRow;

/**
 * The Bulk Campaigns page: its header, the list as it always was (Legacy) and the New UI board (owner request
 * 2026-12-30, “har page ka ui set krde”), from one request every 10 s.
 */
export function CampaignsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tab, setTab] = usePersistentState<CampaignTab>('campaigns-board:tab', 'all');
  const [q, setQ] = usePersistentState<string>('campaigns-board:q', '');
  const [chosen, setChosen] = usePersistentState<string | null>('campaigns-board:chosen', null);
  const alive = useRef(true);
  const load = useCallback(async () => {
    try {
      const r = await api<{ campaigns: Row[] }>('/api/campaigns');
      if (alive.current) setRows(r.campaigns);
    } catch {
      /* the banner explains a stopped server */
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [load]);
  const choose = useCallback((id: string) => setChosen(id), [setChosen]);
  return (
    <>
      <PageHeader
        title="Bulk Campaigns"
        description="Import up to 1,000 keywords at once. Each row becomes the same standard article task as Single Article — previewed, de-duplicated and routed to a writer first (you choose Celebrity or Celebrity 2 for person keywords). Campaigns never publish anything."
        line={rows ? campaignsLine(rows) : 'Loading…'}
        actions={
          <>
            {rows?.length ? (
              <span className="new-only">
                <BoardTabs tabs={CAMPAIGN_TABS.map((t) => ({ ...t, count: rows.filter((c) => inTab(c, t.id)).length }))} active={tab} onChange={setTab} noun="campaign" />
                <BoardSearch value={q} onChange={setQ} label="Search campaigns" placeholder="Search campaigns" />
              </span>
            ) : null}
            <Link href="/campaigns/new" className={buttonClasses('primary')}>
              <Plus className="h-4 w-4" /> New campaign
            </Link>
          </>
        }
      />
      <div className="legacy-only">
        <CampaignList rows={rows} />
      </div>
      <div className="new-only">
        <CampaignBoard rows={rows} tab={tab} q={q} onTab={setTab} onSearch={setQ} chosen={chosen} choose={choose} reload={load} />
      </div>
    </>
  );
}

function CampaignList({ rows }: { rows: Row[] | null }) {
  if (rows === null) return <Card><p className="text-muted text-sm">Loading…</p></Card>;
  if (!rows.length)
    return (
      <Card>
        <EmptyState icon={<Layers className="h-8 w-8" />} title="No campaigns yet" description="Paste keywords (one per line, “keyword | secondary | title”, CSV or spreadsheet columns) to create your first campaign." />
      </Card>
    );
  return (
    <Card padded={false}>
      <table className="table-app">
        <thead>
          <tr>
            <th>Campaign</th>
            <th>Website</th>
            <th>Rows</th>
            <th>Progress</th>
            <th>Status</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const p = c.progress;
            const tasks = p.queued + p.running + p.review + p.drafts + p.failed + p.cancelled + p.waiting;
            const done = p.drafts + p.review + p.failed + p.cancelled;
            return (
              <tr key={c.id}>
                <td>
                  <Link className="font-medium link" href={`/campaigns/${c.id}`}>
                    {c.name}
                  </Link>
                  {c.message ? <div className="text-muted text-xs">{c.message}</div> : null}
                </td>
                <td>
                  <SiteName id={c.websiteId} name={c.website.name} />
                </td>
                <td>{c._count.rows}</td>
                <td className="min-w-48">
                  <ProgressBar value={tasks ? (done / tasks) * 100 : 0} />
                  <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
                    <Chip tone="success">{p.drafts} drafts</Chip>
                    {p.running ? <Chip tone="info">{p.running} running</Chip> : null}
                    {p.queued ? <Chip>{p.queued} queued</Chip> : null}
                    {p.review ? <Chip tone="warning">{p.review} review</Chip> : null}
                    {p.failed ? <Chip tone="danger">{p.failed} failed</Chip> : null}
                  </div>
                </td>
                <td>
                  <CampaignStatusChip status={c.status} />
                </td>
                <td className="text-muted text-xs">
                  <RelativeTime value={c.createdAt} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
