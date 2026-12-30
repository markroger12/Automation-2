import Link from 'next/link';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { AlertTriangle, CircleX, FolderTree, ScrollText } from 'lucide-react';
import { Card, Chip, EmptyState, PageHeader, buttonClasses, formatDateTime } from '@/components/ui';
import { SummaryCard } from '@/components/summary-card';
import { LinkTabs } from '@/components/board-layout';
import { logsLine } from '@/lib/page-lines';

export const metadata = { title: 'Logs' };
export const dynamic = 'force-dynamic';

const PAGE_SIZE = 100;
const LEVELS = ['debug', 'info', 'warn', 'error'] as const;

export default async function LogsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const level = LEVELS.includes(sp.level as (typeof LEVELS)[number]) ? sp.level : undefined;
  const category = sp.category?.slice(0, 60) || undefined;
  const q = sp.q?.slice(0, 200) || undefined;
  const taskId = sp.taskId?.slice(0, 40) || undefined;
  const before = sp.before ? new Date(sp.before) : undefined;

  const where: Prisma.LogWhereInput = {
    ...(level ? { level } : {}),
    ...(category ? { category } : {}),
    ...(taskId ? { taskId } : {}),
    ...(q ? { message: { contains: q } } : {}),
    ...(before && !Number.isNaN(before.getTime()) ? { createdAt: { lt: before } } : {}),
  };
  const since = new Date(Date.now() - 86_400_000);
  const [rows, categories, levels24] = await Promise.all([
    db.log.findMany({ where, orderBy: { createdAt: 'desc' }, take: PAGE_SIZE + 1 }),
    db.log.groupBy({ by: ['category'], _count: { _all: true }, orderBy: { category: 'asc' } }),
    db.log.groupBy({ by: ['level'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
  ]);
  // New UI (owner request 2026-12-30, “har page ka ui set krde”): the last 24 hours by level, and the level as tabs.
  const day = (l: string) => levels24.find((x) => x.level === l)?._count._all ?? 0;
  const day24 = { total: levels24.reduce((n, x) => n + x._count._all, 0), error: day('error'), warn: day('warn') };
  const levelHref = (l: string) => {
    const p = new URLSearchParams({ ...(l ? { level: l } : {}), ...(category ? { category } : {}), ...(q ? { q } : {}), ...(taskId ? { taskId } : {}) });
    return p.size ? `/logs?${p}` : '/logs';
  };
  const biggest = [...categories].sort((a, b) => b._count._all - a._count._all)[0];
  const hasMore = rows.length > PAGE_SIZE;
  const page = rows.slice(0, PAGE_SIZE);
  const nextParams = new URLSearchParams({ ...(level ? { level } : {}), ...(category ? { category } : {}), ...(q ? { q } : {}), ...(taskId ? { taskId } : {}) });
  if (hasMore) nextParams.set('before', page[page.length - 1].createdAt.toISOString());

  return (
    <>
      <PageHeader
        title="Logs"
        description="Persisted application, worker, extension and browser logs. Secrets are redacted before they are stored."
        line={logsLine(day24)}
        newOnlyActions
        actions={<LinkTabs label="Log level" active={level ?? 'all'} tabs={[{ id: 'all', label: 'All', href: levelHref('') }, { id: 'error', label: 'Errors', href: levelHref('error') }, { id: 'warn', label: 'Warnings', href: levelHref('warn') }, { id: 'info', label: 'Info', href: levelHref('info') }, { id: 'debug', label: 'Debug', href: levelHref('debug') }]} />}
      />
      <div className="new-only">
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard icon={<CircleX className="h-4 w-4 text-[#ff3b30]" aria-hidden />} label="Errors" value={day24.error} hint="In the last 24 hours" href="/logs?level=error" active={level === 'error'} />
          <SummaryCard icon={<AlertTriangle className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="Warnings" value={day24.warn} hint="In the last 24 hours" href="/logs?level=warn" active={level === 'warn'} />
          <SummaryCard icon={<ScrollText className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Entries" value={day24.total} hint="In the last 24 hours" href="/logs" active={!level && !category && !q && !taskId} />
          <SummaryCard icon={<FolderTree className="h-4 w-4 text-[#8e8e93]" aria-hidden />} label="Categories" value={categories.length} hint={biggest ? `Most: ${biggest.category}` : 'None yet'} />
        </div>
      </div>
      <Card padded={false}>
        <form className="border-app flex flex-wrap items-end gap-3 border-b px-5 py-3" method="get">
          <label className="text-xs">
            <span className="text-muted mb-1 block">Level</span>
            <select name="level" defaultValue={level ?? ''} className="surface rounded-lg border px-2 py-1.5 text-sm">
              <option value="">All</option>
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs">
            <span className="text-muted mb-1 block">Category</span>
            <select name="category" defaultValue={category ?? ''} className="surface rounded-lg border px-2 py-1.5 text-sm">
              <option value="">All</option>
              {categories.map((c) => (
                <option key={c.category} value={c.category}>
                  {c.category} ({c._count._all})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs">
            <span className="text-muted mb-1 block">Task ID</span>
            <input name="taskId" defaultValue={taskId} className="surface w-52 rounded-lg border px-2 py-1.5 text-sm" />
          </label>
          <label className="min-w-[200px] flex-1 text-xs">
            <span className="text-muted mb-1 block">Message contains</span>
            <input name="q" defaultValue={q} className="surface w-full rounded-lg border px-2 py-1.5 text-sm" />
          </label>
          <button className={buttonClasses('primary', 'sm')} type="submit">
            Filter
          </button>
          <Link className={buttonClasses('ghost', 'sm')} href="/logs">
            Reset
          </Link>
        </form>
        {page.length === 0 ? (
          <EmptyState title="No log entries" description="Nothing matches these filters yet." />
        ) : (
          <div className="max-h-[70vh] overflow-auto">
            <table className="table-app">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Level</th>
                  <th>Category</th>
                  <th>Message</th>
                  <th>Task / stage</th>
                </tr>
              </thead>
              <tbody>
                {page.map((row) => (
                  <tr key={row.id}>
                    <td className="text-muted whitespace-nowrap font-mono text-xs">{formatDateTime(row.createdAt)}</td>
                    <td>
                      <Chip tone={row.level === 'error' ? 'danger' : row.level === 'warn' ? 'warning' : row.level === 'debug' ? 'neutral' : 'info'}>{row.level}</Chip>
                    </td>
                    <td className="whitespace-nowrap">{row.category}</td>
                    <td className="max-w-[640px]">
                      <div className="break-words">{row.message}</div>
                      {row.details ? (
                        <details className="mt-1">
                          <summary className="text-muted cursor-pointer text-xs">details</summary>
                          <pre className="surface-2 mt-1 max-h-60 overflow-auto rounded p-2 text-[11px] whitespace-pre-wrap">{row.details}</pre>
                        </details>
                      ) : null}
                      {row.screenshotPath ? (
                        <a className="text-xs link" href={`/api/files/screenshot?path=${encodeURIComponent(row.screenshotPath)}`} target="_blank" rel="noreferrer">
                          screenshot
                        </a>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap text-xs">
                      {row.taskId ? (
                        <Link className="link" href={`/articles/${row.taskId}`}>
                          {row.taskId.slice(0, 10)}…
                        </Link>
                      ) : (
                        '—'
                      )}
                      {row.stage ? <div className="text-muted">{row.stage}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {hasMore ? (
          <div className="border-app border-t px-5 py-3">
            <Link className={buttonClasses('secondary', 'sm')} href={`/logs?${nextParams.toString()}`}>
              Older entries →
            </Link>
          </div>
        ) : null}
      </Card>
    </>
  );
}
