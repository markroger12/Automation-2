import Link from 'next/link';
import { FileCheck2, Globe2, Layers, LoaderCircle, PenLine, TriangleAlert, Zap } from 'lucide-react';
import { db } from '@/lib/db';
import { getExtensionHealth, getWorkerHealth } from '@/lib/health';
import { siteSummaries, taskGroupCounts } from '@/lib/stats';
import { LANGUAGE_LABELS, moduleDisplayName, statusGroup, type Language } from '@/lib/domain';
import { Card, Chip, EmptyState, LinkButton, PageHeader, ProgressBar, Stat, StatusChip, formatRelative, plural } from '@/components/ui';
import { ensureCustomWriters } from '@/lib/writers/store';
import { setupState } from '@/lib/setup';
import { SetupBanner } from '@/components/setup-checklist';
import { ErrorBoundary } from '@/components/error-boundary';
import { SiteIcon } from '@/components/site-icon';
import { SummaryCard } from '@/components/summary-card';
import { TONE_DOT, boardStatus, type Tone } from '@/lib/tasks/board-view';

export const metadata = { title: 'Overview' };

export default async function OverviewPage() {
  await ensureCustomWriters();
  // The health warnings are in the banner above every page (app/(dashboard)/layout.tsx), not repeated here.
  const [counts, worker, extension, sites, recent, setup] = await Promise.all([
    taskGroupCounts(),
    getWorkerHealth(),
    getExtensionHealth(),
    siteSummaries(),
    db.articleTask.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: { id: true, keyword: true, status: true, percent: true, moduleKey: true, updatedAt: true, message: true, website: { select: { id: true, name: true } } },
    }),
    setupState(),
  ]);
  const needs = counts.review + counts.paused + counts.failed;

  return (
    <>
      <PageHeader
        title="Overview"
        description="Your articles, websites and the app's health at a glance, live from this PC."
        line={`${plural(counts.total, 'article')} · ${counts.running} running · ${needs} need${needs === 1 ? 's' : ''} you · ${plural(sites.length, 'website')}${worker.state === 'online' ? '' : ' · worker not running'}`}
        actions={
          <>
            <LinkButton href="/single-article" variant="primary">
              <PenLine className="h-4 w-4" /> Single Article
            </LinkButton>
            <LinkButton href="/campaigns">
              <Layers className="h-4 w-4" /> Bulk Campaign
            </LinkButton>
          </>
        }
      />

      <ErrorBoundary name="setup checklist banner">
        <SetupBanner initial={setup} />
      </ErrorBoundary>

      <div className="new-only">
        <OverviewBoard counts={counts} needs={needs} worker={worker} extension={extension} sites={sites} recent={recent} />
      </div>

      <div className="legacy-only">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <Stat label="All articles" value={counts.total} hint="Article History" href="/history" />
        <Stat label="Queued" value={counts.queued} hint="waiting to start" href="/queue?group=queued" />
        <Stat label="Running" value={counts.running} hint="being written" href="/queue?group=running" />
        <Stat label="Review" value={counts.review} tone={counts.review ? 'warning' : undefined} hint="needs you" href="/queue?group=review" />
        <Stat label="Paused" value={counts.paused} tone={counts.paused ? 'warning' : undefined} hint="sign-in or limits" href="/queue?group=paused" />
        <Stat label="Drafts" value={counts.draft} tone={counts.draft ? 'success' : undefined} hint="in WordPress" href="/history?group=draft" />
        <Stat label="Failed" value={counts.failed} tone={counts.failed ? 'danger' : undefined} hint="open to retry" href="/queue?group=failed" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card title="Recent work" className="xl:col-span-2" padded={false} actions={<LinkButton href="/queue" size="sm">Open queue</LinkButton>}>
          {recent.length === 0 ? (
            <EmptyState
              title="No articles yet"
              description="Start one article from Single Article, or import many keywords in Bulk Campaigns."
              action={<LinkButton href="/single-article" variant="primary">Write a single article</LinkButton>}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="table-app">
                <thead>
                  <tr>
                    <th>Article</th>
                    <th>Status</th>
                    <th className="w-36">Progress</th>
                    <th className="text-right">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((task) => (
                    <tr key={task.id}>
                      <td className="max-w-0 w-full">
                        <Link className="block truncate font-medium hover:underline" href={`/articles/${task.id}`} title={task.keyword}>
                          {task.keyword}
                        </Link>
                        <div className="text-muted flex min-w-0 items-center gap-1.5 text-xs" title={task.message ?? undefined}>
                          <SiteIcon id={task.website.id} name={task.website.name} size="xs" />
                          <span className="truncate">
                            {task.website.name} · {moduleDisplayName(task.moduleKey)}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <StatusChip status={task.status} />
                      </td>
                      <td>
                        <ProgressBar label={`Progress of ${task.keyword}`} value={task.percent} tone={task.status === 'FAILED' ? 'danger' : task.status === 'COMPLETED' ? 'success' : 'brand'} />
                      </td>
                      <td className="text-muted whitespace-nowrap text-right">{formatRelative(task.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="System health" description="Live heartbeats; stale ones count as offline.">
          <ul className="space-y-3 text-sm">
            <li className="flex items-center justify-between gap-3">
              <span>Worker</span>
              <Chip tone={worker.state === 'online' ? 'success' : 'danger'}>
                {worker.state === 'online' ? 'Online' : worker.state === 'stale' ? 'Stale heartbeat' : 'Offline'}
              </Chip>
            </li>
            <li className="text-muted -mt-2 text-xs">Last heartbeat: <span suppressHydrationWarning>{formatRelative(worker.lastSeenAt)}</span></li>
            <li className="flex items-center justify-between gap-3">
              <span>ChatGPT extension</span>
              <Chip tone={extension.state === 'connected' ? 'success' : 'warning'}>
                {extension.state === 'connected' ? `Connected · ${plural(extension.tabs, 'tab')}` : extension.state === 'stale' ? 'Not responding' : 'Not paired'}
              </Chip>
            </li>
            <li className="text-muted -mt-2 text-xs">
              Last seen: {formatRelative(extension.lastSeenAt)}
              {extension.version ? ` · v${extension.version}` : ''}
            </li>
            <li className="flex items-center justify-between gap-3">
              <span>WordPress sessions</span>
              <span className="text-muted text-xs">
                {sites.filter((s) => s.sessionState === 'ACTIVE').length} active / {plural(sites.length, 'site')}
              </span>
            </li>
          </ul>
          <div className="mt-4 flex gap-2">
            <LinkButton href="/diagnostics" size="sm">Diagnostics</LinkButton>
            <LinkButton href="/automation-chrome" size="sm">Automation Chrome</LinkButton>
          </div>
        </Card>
      </div>

      <Card title="Websites" className="mt-6" padded={false} actions={<LinkButton href="/websites" size="sm">Manage</LinkButton>}>
        {sites.length === 0 ? (
          <EmptyState title="No websites configured" description="Add a WordPress site with its user name and password: the app logs in and syncs its categories." action={<LinkButton href="/websites" variant="primary">Add website</LinkButton>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-app">
              <thead>
                <tr>
                  <th>Website</th>
                  <th>Language</th>
                  <th>Session</th>
                  <th>Categories</th>
                  <th>Queued</th>
                  <th>Running</th>
                  <th>Review</th>
                  <th>Drafts</th>
                  <th>Failed</th>
                  <th title="Verified complete drafts in the last 24 hours">Verified 24h</th>
                  <th>Publishing</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => (
                  <tr key={site.id}>
                    <td>
                      <Link href={`/websites/${site.id}`} className="inline-flex items-center gap-2 font-medium hover:underline">
                        <SiteIcon id={site.id} name={site.name} size="sm" />
                        {site.name}
                      </Link>
                      {!site.active ? <Chip className="ml-2">inactive</Chip> : site.paused ? <Chip tone="warning" className="ml-2">paused</Chip> : null}
                    </td>
                    <td>{LANGUAGE_LABELS[site.language as Language] ?? site.language}</td>
                    <td>
                      <Chip tone={site.sessionState === 'ACTIVE' ? 'success' : site.sessionState === 'LOGIN_REQUIRED' ? 'warning' : site.sessionState === 'ERROR' ? 'danger' : 'neutral'}>
                        {site.sessionState.replace('_', ' ').toLowerCase()}
                      </Chip>
                    </td>
                    <td className="tabular-nums">{site.categories}</td>
                    <td className="tabular-nums">{site.counts.queued}</td>
                    <td className="tabular-nums">{site.counts.running}</td>
                    <td className="tabular-nums">{site.counts.review}</td>
                    <td className="tabular-nums">{site.counts.draft}</td>
                    <td className="tabular-nums">{site.counts.failed}</td>
                    <td className="tabular-nums">{site.verified24h}</td>
                    <td>{site.canPublish ? <Chip tone="danger">can publish</Chip> : <Chip>drafts only</Chip>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      </div>
    </>
  );
}

const BAR: Record<Tone, string> = { blue: 'bg-[#0a7aff]', orange: 'bg-[#ff9f0a]', green: 'bg-[#30c552]', red: 'bg-[#ff3b30]', gray: 'bg-[#a1a1a6]' };
const SESSION_DOT: Record<string, string> = { ACTIVE: 'bg-[#30c552]', LOGIN_REQUIRED: 'bg-[#ff9f0a]', ERROR: 'bg-[#ff3b30]' };

type OverviewData = {
  counts: Awaited<ReturnType<typeof taskGroupCounts>>;
  needs: number;
  worker: Awaited<ReturnType<typeof getWorkerHealth>>;
  extension: Awaited<ReturnType<typeof getExtensionHealth>>;
  sites: Awaited<ReturnType<typeof siteSummaries>>;
  recent: { id: string; keyword: string; status: string; percent: number; moduleKey: string; updatedAt: Date; message: string | null; website: { id: string; name: string } }[];
};

/**
 * The Overview in the New UI (owner request 2026-12-30: “har page ka ui set krde”, every page like the Article Queue
 * mockup): four cards, the recent work as the queue's list, the app's health in a panel beside it, the websites below.
 */
function OverviewBoard({ counts, needs, worker, extension, sites, recent }: OverviewData) {
  const signedIn = sites.filter((s) => s.sessionState === 'ACTIVE').length;
  const needsHint = [counts.review ? `${counts.review} to review` : '', counts.paused ? `${counts.paused} paused` : '', counts.failed ? `${counts.failed} failed` : ''].filter(Boolean).slice(0, 2).join(' · ') || 'Nothing waiting';
  const health: { dot: string; label: string; value: string; href: string }[] = [
    { dot: worker.state === 'online' ? 'bg-[#30c552]' : worker.state === 'stale' ? 'bg-[#ff9f0a]' : 'bg-[#ff3b30]', label: 'Worker', value: worker.state === 'online' ? 'Running' : worker.state === 'stale' ? 'Not responding' : 'Stopped', href: '/diagnostics' },
    {
      dot: extension.state === 'connected' ? 'bg-[#30c552]' : 'bg-[#ff9f0a]',
      label: 'ChatGPT',
      value: extension.state === 'connected' ? `Connected · ${plural(extension.tabs, 'tab')}` : extension.state === 'stale' ? 'Not responding' : 'Not paired',
      href: '/automation-chrome',
    },
    { dot: signedIn === sites.length && sites.length ? 'bg-[#30c552]' : 'bg-[#ff9f0a]', label: 'WordPress', value: `${signedIn} of ${plural(sites.length, 'website')} signed in`, href: '/websites' },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <SummaryCard icon={<Zap className="h-4 w-4 text-[#0a7aff]" aria-hidden />} label="Running" value={counts.running} hint={counts.queued ? `${counts.queued} queued` : 'Nothing queued'} href="/queue?group=running" />
        <SummaryCard icon={<TriangleAlert className="h-4 w-4 text-[#ff9f0a]" aria-hidden />} label="Needs you" value={needs} hint={needsHint} href="/queue?group=needs" />
        <SummaryCard icon={<FileCheck2 className="h-4 w-4 text-[#30c552]" aria-hidden />} label="Drafts" value={counts.draft} hint={`of ${plural(counts.total, 'article')} in WordPress`} href="/history?group=draft" />
        <SummaryCard icon={<Globe2 className="h-4 w-4 text-[#bf5af2]" aria-hidden />} label="Websites" value={sites.length} hint={`${signedIn} signed in`} href="/websites" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <section className="board-table overflow-hidden rounded-xl" aria-label="Recent work">
          <div className="flex items-center justify-between gap-3 border-b border-[var(--hairline)] px-4 py-2.5">
            <h2 className="text-[13px] font-semibold">Recent work</h2>
            <Link href="/queue" className="text-[12.5px] font-medium text-[var(--accent)] hover:underline">
              Open the queue →
            </Link>
          </div>
          {recent.length === 0 ? (
            <EmptyState title="No articles yet" description="Start one article from Single Article, or import many keywords in Bulk Campaigns." action={<LinkButton href="/single-article" variant="primary">Write a single article</LinkButton>} />
          ) : (
            <div className="@container">
              <table className="board-list w-full table-fixed text-[13px]">
                <thead>
                  <tr>
                    <th className="pl-4">Article</th>
                    <th className="w-11 @min-[620px]:w-36">
                      <span className="sr-only @min-[620px]:not-sr-only">Website</span>
                    </th>
                    <th className="w-[8.5rem]">Status</th>
                    <th className="hidden w-28 @min-[520px]:table-cell">Progress</th>
                    <th className="w-16 pr-4">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((t) => {
                    const st = boardStatus(t.status);
                    const running = statusGroup(t.status) === 'running';
                    return (
                      <tr key={t.id}>
                        <td className="min-w-0 pl-4">
                          <Link href={`/articles/${t.id}`} className="block truncate font-medium hover:underline" title={t.keyword}>
                            {t.keyword}
                          </Link>
                          <div className="sub truncate text-xs" title={t.message ?? undefined}>
                            {moduleDisplayName(t.moduleKey)}
                          </div>
                        </td>
                        <td>
                          <span className="flex min-w-0 items-center gap-2" title={t.website.name}>
                            <SiteIcon id={t.website.id} name={t.website.name} size="xs" />
                            <span className="hidden truncate @min-[620px]:inline">{t.website.name}</span>
                          </span>
                        </td>
                        <td>
                          <span className="flex items-center gap-1.5">
                            {running ? <LoaderCircle className="h-3 w-3 shrink-0 animate-spin text-[#0a7aff]" aria-hidden /> : <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${TONE_DOT[st.tone]}`} aria-hidden />}
                            <span className="truncate">{st.label}</span>
                          </span>
                        </td>
                        <td className="hidden @min-[520px]:table-cell">
                          <div className="bar-track h-1 overflow-hidden rounded-full" role="progressbar" aria-label={`Progress of ${t.keyword}`} aria-valuenow={t.percent} aria-valuemin={0} aria-valuemax={100}>
                            <div className={`bar-fill h-full rounded-full ${BAR[st.tone]}`} style={{ width: `${Math.max(0, Math.min(100, t.percent))}%` }} />
                          </div>
                        </td>
                        <td className="sub pr-4 tabular-nums" suppressHydrationWarning>
                          {formatRelative(t.updatedAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="board-table h-fit overflow-hidden rounded-xl" aria-label="System health">
          <div className="border-b border-[var(--hairline)] px-4 py-2.5">
            <h2 className="text-[13px] font-semibold">System health</h2>
            <p className="text-muted text-[11.5px]">Live heartbeats; stale ones count as not running.</p>
          </div>
          <ul className="divide-y divide-[var(--hairline)] text-[13px]">
            {health.map((h) => (
              <li key={h.label}>
                <Link href={h.href} className="flex items-center gap-2.5 px-4 py-2.5 hover:bg-[var(--nav-active)]">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${h.dot}`} aria-hidden />
                  <span className="font-medium">{h.label}</span>
                  <span className="text-muted ml-auto truncate text-right" title={h.value}>
                    {h.value}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="text-muted border-t border-[var(--hairline)] px-4 py-2 text-[11.5px]" suppressHydrationWarning>
            Worker heartbeat {formatRelative(worker.lastSeenAt)} · ChatGPT seen {formatRelative(extension.lastSeenAt)}
            {extension.version ? ` · v${extension.version}` : ''}
          </p>
        </aside>
      </div>

      <section className="board-table overflow-hidden rounded-xl" aria-label="Websites">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--hairline)] px-4 py-2.5">
          <h2 className="text-[13px] font-semibold">Websites</h2>
          <Link href="/websites" className="text-[12.5px] font-medium text-[var(--accent)] hover:underline">
            Manage →
          </Link>
        </div>
        {sites.length === 0 ? (
          <EmptyState title="No websites yet" description="Add a WordPress site with its user name and password: the app logs in and syncs its categories." action={<LinkButton href="/websites" variant="primary">Add website</LinkButton>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="board-list w-full min-w-[720px] text-[13px]">
              <thead>
                <tr>
                  <th className="pl-4">Website</th>
                  <th>Sign-in</th>
                  <th className="text-right">Queued</th>
                  <th className="text-right">Running</th>
                  <th className="text-right">Review</th>
                  <th className="text-right">Drafts</th>
                  <th className="text-right">Failed</th>
                  <th className="text-right" title="Verified complete drafts in the last 24 hours">Verified 24h</th>
                  <th className="pr-4">Publishing</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => (
                  <tr key={site.id}>
                    <td className="pl-4">
                      <Link href={`/websites/${site.id}`} className="inline-flex items-center gap-2 font-medium hover:underline">
                        <SiteIcon id={site.id} name={site.name} size="sm" />
                        {site.name}
                      </Link>
                      <span className="sub ml-2 text-xs">
                        {LANGUAGE_LABELS[site.language as Language] ?? site.language}
                        {!site.active ? ' · inactive' : site.paused ? ' · paused' : ''}
                      </span>
                    </td>
                    <td>
                      <span className="flex items-center gap-1.5">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${SESSION_DOT[site.sessionState] ?? 'bg-[#a1a1a6]'}`} aria-hidden />
                        {site.sessionState === 'ACTIVE' ? 'Signed in' : site.sessionState === 'LOGIN_REQUIRED' ? 'Login needed' : site.sessionState === 'ERROR' ? 'Error' : 'Not checked'}
                      </span>
                    </td>
                    <td className="text-right tabular-nums">{site.counts.queued}</td>
                    <td className="text-right tabular-nums">{site.counts.running}</td>
                    <td className="text-right tabular-nums">{site.counts.review}</td>
                    <td className="text-right tabular-nums">{site.counts.draft}</td>
                    <td className="text-right tabular-nums">{site.counts.failed}</td>
                    <td className="text-right tabular-nums">{site.verified24h}</td>
                    <td className="pr-4">{site.canPublish ? <span className="font-medium text-[#ff3b30]">Can publish</span> : <span className="sub">Drafts only</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
